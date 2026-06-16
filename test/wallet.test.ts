import { describe, expect, it } from "vitest";
import { FakeClock } from "../src/testing/fake-clock.js";
import { ReliableSender } from "../src/transactions/reliable-sender.js";
import type { SenderRpc, SignatureStatus } from "../src/transactions/types.js";
import { ResilientWallet, wrapWallet } from "../src/wallet/resilient-wallet.js";
import { createWeb3Serializer } from "../src/wallet/web3-serializer.js";

interface FakeTx {
  readonly instructions: string[];
  readonly signed?: boolean;
}

function confirmingRpc(): SenderRpc & { sends: number } {
  const rpc = {
    sends: 0,
    async sendRawTransaction() {
      rpc.sends += 1;
      return "sig-1";
    },
    async getSignatureStatus(): Promise<SignatureStatus | null> {
      return { confirmationStatus: "confirmed", err: null, slot: 1 };
    },
    async getBlockHeight() {
      return 1;
    },
  };
  return rpc;
}

describe("ResilientWallet", () => {
  it("signs with the wallet then broadcasts via the sender", async () => {
    const clock = new FakeClock();
    const rpc = confirmingRpc();
    const sender = new ReliableSender({ rpc, runtime: clock.asRuntime() });

    const wallet = {
      signTransaction: async (tx: FakeTx): Promise<FakeTx> => ({ ...tx, signed: true }),
    };
    let serializedSigned = false;
    const serializer = {
      serialize: (signed: FakeTx) => {
        serializedSigned = signed.signed === true;
        return { base64Tx: "BASE64", signature: "sig-1" };
      },
    };

    const resilient = new ResilientWallet({ wallet, sender, serializer });
    const result = await resilient.signAndSend(
      { instructions: ["transfer"] },
      { lastValidBlockHeight: 100 },
    );

    expect(serializedSigned).toBe(true); // wallet signed before serialization
    expect(result.outcome).toBe("confirmed");
    expect(result.signature).toBe("sig-1");
    expect(rpc.sends).toBe(1);
  });

  it("honours the default route", async () => {
    const clock = new FakeClock();
    const rpc = confirmingRpc();
    const sender = new ReliableSender({ rpc, runtime: clock.asRuntime() });
    const wrapped = wrapWallet<FakeTx>({
      wallet: { signTransaction: async (t) => t },
      sender,
      serializer: { serialize: () => ({ base64Tx: "B", signature: "sig-1" }) },
      defaultRoute: "rpc",
    });
    const res = await wrapped.signAndSend({ instructions: [] }, { lastValidBlockHeight: 100 });
    expect(res.route).toBe("rpc");
  });
});

describe("createWeb3Serializer", () => {
  it("uses injected encode/getSignature functions", () => {
    const serializer = createWeb3Serializer({
      encode: () => "WIRE64",
      getSignature: () => "SIG",
    });
    expect(serializer.serialize({} as never)).toEqual({ base64Tx: "WIRE64", signature: "SIG" });
  });
});
