import { describe, expect, it, vi } from "vitest";
import {
  type CliIo,
  DEFAULT_ENDPOINTS,
  benchmarkCommand,
  consoleIo,
  healthCommand,
  watchCommand,
} from "../src/cli/commands.js";
import { FakeClock } from "../src/testing/fake-clock.js";
import { createMockTransport, fail, ok } from "../src/testing/mock-transport.js";
import type { SenderRpc, SignatureStatus } from "../src/transactions/types.js";

/** A {@link CliIo} that accumulates emitted lines for assertions. */
function captureIo(): CliIo & { lines: string[] } {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line) };
}

/** Strips ANSI color codes so assertions are color-agnostic. */
function plain(lines: string[]): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping ANSI escapes
  return lines.join("\n").replace(/\[[0-9;]*m/g, "");
}

/** Builds a {@link SenderRpc} fake that returns scripted statuses. */
function fakeRpc(statuses: Array<SignatureStatus | null>): SenderRpc {
  let call = 0;
  return {
    sendRawTransaction: async () => "sig",
    getBlockHeight: async () => 0,
    getSignatureStatus: async () => {
      const status = statuses[Math.min(call, statuses.length - 1)] ?? null;
      call += 1;
      return status;
    },
  };
}

describe("DEFAULT_ENDPOINTS", () => {
  it("points at mainnet-beta", () => {
    expect(DEFAULT_ENDPOINTS).toEqual(["https://api.mainnet-beta.solana.com"]);
  });
});

describe("consoleIo", () => {
  it("writes a newline-terminated line to stdout", () => {
    const spy = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    consoleIo.log("hello");
    expect(spy).toHaveBeenCalledWith("hello\n");
    spy.mockRestore();
  });

  it("benchmark falls back to consoleIo when no io is supplied", async () => {
    const spy = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const transport = createMockTransport([ok({}, 1)]);
    await benchmarkCommand({ endpoints: ["http://a"], samples: 1, transport });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("healthCommand", () => {
  it("returns a healthy snapshot and prints a table", async () => {
    const io = captureIo();
    const transport = createMockTransport([ok({ slot: 1 }, 12)]);
    const health = await healthCommand({
      endpoints: ["http://a", "http://b"],
      transport,
      io,
    });

    expect(health).toHaveLength(2);
    expect(health.every((h) => h.healthy)).toBe(true);
    expect(health[0]?.name).toBe("a");
    const text = plain(io.lines);
    expect(text).toContain("endpoint");
    expect(text).toContain("yes");
    expect(text).toContain("a");
  });

  it("marks an endpoint unhealthy when every probe fails", async () => {
    const io = captureIo();
    const clock = new FakeClock();
    const transport = createMockTransport([fail("server-error")], { clock });
    const health = await healthCommand({
      endpoints: ["http://a"],
      transport,
      runtime: clock.asRuntime(),
      io,
    });

    expect(health[0]?.healthy).toBe(false);
    expect(health[0]?.totalFailures).toBeGreaterThan(0);
    expect(plain(io.lines)).toContain("no");
  });

  it("prints JSON when json:true", async () => {
    const io = captureIo();
    const transport = createMockTransport([ok({ slot: 1 })]);
    const health = await healthCommand({
      endpoints: ["http://a"],
      transport,
      json: true,
      io,
    });

    const parsed = JSON.parse(io.lines.join("\n")) as typeof health;
    expect(parsed[0]?.name).toBe("a");
    expect(io.lines.join("\n")).not.toContain("endpoint ");
  });

  it("builds its own transport when none is provided", async () => {
    const io = captureIo();
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: 1 }),
    });
    const health = await healthCommand({
      endpoints: ["https://api.mainnet-beta.solana.com"],
      fetchImpl,
      io,
    });
    expect(health).toHaveLength(1);
    expect(health[0]?.name).toBe("api.mainnet-beta.solana.com");
    expect(health[0]?.healthy).toBe(true);
  });
});

describe("benchmarkCommand", () => {
  it("returns a ranking sorted fastest-first", async () => {
    const io = captureIo();
    const clock = new FakeClock();
    // Each benchmark sample drives both endpoints in order (slow then fast).
    // Even calls = slow endpoint (40ms), odd calls = fast endpoint (4ms).
    const transport = createMockTransport(
      (call: number) => (call % 2 === 0 ? ok({}, 40) : ok({}, 4)),
      { clock },
    );
    const ranking = await benchmarkCommand({
      endpoints: ["http://slow", "http://fast"],
      samples: 4,
      transport,
      runtime: clock.asRuntime(),
      io,
    });

    expect(ranking).toHaveLength(2);
    expect(ranking[0]?.name).toBe("fast");
    expect(ranking[0]?.avgLatencyMs).toBeLessThan(
      ranking[1]?.avgLatencyMs ?? Number.POSITIVE_INFINITY,
    );
    expect(plain(io.lines)).toContain("benchmark");
    expect(io.lines.length).toBeGreaterThan(1);
  });

  it("uses the default sample count of 20", async () => {
    const io = captureIo();
    const transport = createMockTransport([ok({}, 1)]);
    const ranking = await benchmarkCommand({
      endpoints: ["http://a"],
      transport,
      io,
    });
    expect(ranking).toHaveLength(1);
    // 20 samples x 1 endpoint = 20 calls.
    expect((transport as { calls: number }).calls).toBe(20);
  });

  it("records failures in the ranking", async () => {
    const io = captureIo();
    const transport = createMockTransport([fail("network")], { clock: new FakeClock() });
    const ranking = await benchmarkCommand({
      endpoints: ["http://a"],
      samples: 3,
      transport,
      io,
    });
    expect(ranking[0]?.failures).toBeGreaterThan(0);
  });
});

describe("watchCommand", () => {
  const runtime = new FakeClock().asRuntime();

  it("confirms when the status reaches 'confirmed'", async () => {
    const io = captureIo();
    const rpc = fakeRpc([
      null,
      { confirmationStatus: "processed", err: null, slot: 1 },
      { confirmationStatus: "confirmed", err: null, slot: 2 },
    ]);
    const result = await watchCommand({ signature: "sig", rpc, runtime, io });
    expect(result?.confirmationStatus).toBe("confirmed");
    const text = plain(io.lines);
    expect(text).toContain("not found");
    expect(text).toContain("processed");
    expect(text).toContain("confirmed");
  });

  it("stops on transaction error", async () => {
    const io = captureIo();
    const rpc = fakeRpc([
      { confirmationStatus: "processed", err: { InstructionError: 1 }, slot: 3 },
    ]);
    const result = await watchCommand({ signature: "sig", rpc, runtime, io });
    expect(result?.err).not.toBeNull();
    expect(plain(io.lines)).toContain("failed");
  });

  it("finalized is also terminal", async () => {
    const io = captureIo();
    const rpc = fakeRpc([{ confirmationStatus: "finalized", err: null, slot: 4 }]);
    const result = await watchCommand({ signature: "sig", rpc, runtime, io });
    expect(result?.confirmationStatus).toBe("finalized");
  });

  it("stops at maxPolls and returns the last status", async () => {
    const io = captureIo();
    const rpc = fakeRpc([{ confirmationStatus: "processed", err: null, slot: 5 }]);
    const result = await watchCommand({
      signature: "sig",
      rpc,
      runtime,
      maxPolls: 3,
      pollIntervalMs: 500,
      io,
    });
    expect(result?.confirmationStatus).toBe("processed");
    expect(io.lines.filter((l) => l.includes("poll"))).toHaveLength(3);
  });

  it("returns null when the signature is never found", async () => {
    const io = captureIo();
    const rpc = fakeRpc([null]);
    const result = await watchCommand({ signature: "sig", rpc, runtime, maxPolls: 2, io });
    expect(result).toBeNull();
    expect(io.lines.every((l) => l.includes("not found"))).toBe(true);
  });
});
