import { describe, expect, it } from "vitest";
import type { JitoClient } from "../src/jito/jito-client.js";
import { FakeClock } from "../src/testing/fake-clock.js";
import { ReliableSender } from "../src/transactions/reliable-sender.js";
import type { SenderRpc, SignatureStatus, SignedTransaction } from "../src/transactions/types.js";
import type { MetricEvent } from "../src/types/index.js";
import { rejection } from "./helpers.js";

const TX: SignedTransaction = {
  base64Tx: "BASE64",
  signature: "sig-1",
  lastValidBlockHeight: 200,
};

function fakeRpc(opts: {
  statuses?: (SignatureStatus | null)[];
  blockHeights?: number[] | number;
}): SenderRpc & { sends: number } {
  let statusCall = 0;
  let heightCall = 0;
  const rpc = {
    sends: 0,
    async sendRawTransaction() {
      rpc.sends += 1;
      return TX.signature;
    },
    async getSignatureStatus(): Promise<SignatureStatus | null> {
      const list = opts.statuses ?? [];
      const v = list.length === 0 ? null : (list[Math.min(statusCall, list.length - 1)] ?? null);
      statusCall += 1;
      return v;
    },
    async getBlockHeight(): Promise<number> {
      if (typeof opts.blockHeights === "number") return opts.blockHeights;
      const list = opts.blockHeights ?? [100];
      const v = list[Math.min(heightCall, list.length - 1)] ?? 100;
      heightCall += 1;
      return v;
    },
  };
  return rpc;
}

function setup() {
  const clock = new FakeClock();
  const events: MetricEvent[] = [];
  return { clock, events, metrics: { record: (e: MetricEvent) => events.push(e) } };
}

describe("ReliableSender", () => {
  it("confirms once the target commitment is reached", async () => {
    const { clock, events, metrics } = setup();
    const rpc = fakeRpc({
      statuses: [null, { confirmationStatus: "confirmed", err: null, slot: 7 }],
      blockHeights: 100,
    });
    const sender = new ReliableSender({
      rpc,
      runtime: clock.asRuntime(),
      metrics,
      pollIntervalMs: 100,
    });
    const res = await sender.sendAndConfirm(TX);
    expect(res.outcome).toBe("confirmed");
    expect(res.route).toBe("rpc");
    expect(res.slot).toBe(7);
    expect(res.attempts).toBeGreaterThanOrEqual(1);
    expect(events.some((e) => e.type === "transaction" && e.outcome === "confirmed")).toBe(true);
  });

  it("waits for the configured commitment level", async () => {
    const { clock } = setup();
    const rpc = fakeRpc({
      statuses: [
        { confirmationStatus: "processed", err: null },
        { confirmationStatus: "processed", err: null },
        { confirmationStatus: "finalized", err: null, slot: 9 },
      ],
      blockHeights: 100,
    });
    const sender = new ReliableSender({
      rpc,
      runtime: clock.asRuntime(),
      commitment: "finalized",
      pollIntervalMs: 100,
    });
    const res = await sender.sendAndConfirm(TX);
    expect(res.slot).toBe(9);
  });

  it("throws when the transaction fails on-chain", async () => {
    const { clock } = setup();
    const rpc = fakeRpc({
      statuses: [{ confirmationStatus: "processed", err: { InstructionError: [0, "Custom"] } }],
      blockHeights: 100,
    });
    const sender = new ReliableSender({ rpc, runtime: clock.asRuntime() });
    const err = await rejection(sender.sendAndConfirm(TX));
    expect(err.outcome).toBe("failed");
  });

  it("throws when the blockhash expires", async () => {
    const { clock } = setup();
    const rpc = fakeRpc({ statuses: [], blockHeights: 201 });
    const sender = new ReliableSender({ rpc, runtime: clock.asRuntime() });
    const err = await rejection(sender.sendAndConfirm(TX));
    expect(err.outcome).toBe("expired");
  });

  it("throws on timeout when never confirmed", async () => {
    const { clock } = setup();
    const rpc = fakeRpc({ statuses: [], blockHeights: 100 });
    const sender = new ReliableSender({
      rpc,
      runtime: clock.asRuntime(),
      timeoutMs: 300,
      pollIntervalMs: 100,
    });
    const err = await rejection(sender.sendAndConfirm(TX));
    expect(err.outcome).toBe("timeout");
  });

  it("rebroadcasts on the configured cadence", async () => {
    const { clock } = setup();
    const rpc = fakeRpc({ statuses: [], blockHeights: 100 });
    const sender = new ReliableSender({
      rpc,
      runtime: clock.asRuntime(),
      timeoutMs: 1000,
      pollIntervalMs: 100,
      rebroadcastIntervalMs: 300,
    });
    await rejection(sender.sendAndConfirm(TX));
    // ~1000ms / 300ms rebroadcast ≈ 4 broadcasts (first + every 300ms).
    expect(rpc.sends).toBeGreaterThanOrEqual(3);
    expect(rpc.sends).toBeLessThanOrEqual(5);
  });

  it("routes via Jito when requested", async () => {
    const { clock } = setup();
    const rpc = fakeRpc({
      statuses: [{ confirmationStatus: "confirmed", err: null }],
      blockHeights: 100,
    });
    let jitoSends = 0;
    const jito = {
      sendTransaction: async () => {
        jitoSends += 1;
        return "sig-1";
      },
    } as unknown as JitoClient;
    const sender = new ReliableSender({ rpc, jito, runtime: clock.asRuntime() });
    const res = await sender.sendAndConfirm(TX, { route: "jito" });
    expect(res.route).toBe("jito");
    expect(jitoSends).toBe(1);
    expect(rpc.sends).toBe(0);
  });

  it("keeps reporting the Jito route even after an RPC re-broadcast", async () => {
    const { clock } = setup();
    // Stays unconfirmed long enough to trigger a re-broadcast, then confirms.
    const rpc = fakeRpc({
      statuses: [null, null, { confirmationStatus: "confirmed", err: null }],
      blockHeights: 100,
    });
    const jito = { sendTransaction: async () => "sig-1" } as unknown as JitoClient;
    const sender = new ReliableSender({
      rpc,
      jito,
      runtime: clock.asRuntime(),
      pollIntervalMs: 100,
      rebroadcastIntervalMs: 100,
    });
    const res = await sender.sendAndConfirm(TX, { route: "jito" });
    expect(res.route).toBe("jito"); // not overwritten by the RPC re-broadcast
    expect(rpc.sends).toBeGreaterThanOrEqual(1); // a re-broadcast did happen via RPC
  });

  it("survives a transient signature-status failure and still confirms", async () => {
    const { clock } = setup();
    let statusCalls = 0;
    const rpc: SenderRpc & { sends: number } = {
      sends: 0,
      async sendRawTransaction() {
        rpc.sends += 1;
        return TX.signature;
      },
      async getSignatureStatus(): Promise<SignatureStatus | null> {
        statusCalls += 1;
        if (statusCalls === 1) throw new Error("RPC flap");
        return { confirmationStatus: "confirmed", err: null, slot: 3 };
      },
      async getBlockHeight() {
        return 100;
      },
    };
    const sender = new ReliableSender({ rpc, runtime: clock.asRuntime(), pollIntervalMs: 50 });
    const res = await sender.sendAndConfirm(TX);
    expect(res.outcome).toBe("confirmed");
    expect(res.slot).toBe(3);
  });

  it("falls back to RPC when Jito submission fails", async () => {
    const { clock, events, metrics } = setup();
    const rpc = fakeRpc({
      statuses: [{ confirmationStatus: "confirmed", err: null }],
      blockHeights: 100,
    });
    const jito = {
      sendTransaction: async () => {
        throw new Error("jito down");
      },
    } as unknown as JitoClient;
    const sender = new ReliableSender({ rpc, jito, runtime: clock.asRuntime(), metrics });
    const res = await sender.sendAndConfirm(TX, { route: "jito" });
    expect(res.route).toBe("rpc");
    expect(rpc.sends).toBe(1);
    expect(events.some((e) => e.type === "failover" && e.from === "jito")).toBe(true);
  });
});
