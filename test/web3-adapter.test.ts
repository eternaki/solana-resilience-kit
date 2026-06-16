import { describe, expect, it } from "vitest";
import { type Web3RpcLike, createWeb3SenderRpc } from "../src/transactions/web3-adapter.js";

function makeRpc(overrides: Partial<Web3RpcLike> = {}): Web3RpcLike {
  return {
    sendTransaction: () => ({ send: async () => "sig-xyz" }),
    getSignatureStatuses: () => ({
      send: async () => ({ value: [{ confirmationStatus: "confirmed", err: null, slot: 5n }] }),
    }),
    getBlockHeight: () => ({ send: async () => 123n }),
    ...overrides,
  };
}

describe("createWeb3SenderRpc", () => {
  it("sends a base64 transaction and returns the signature", async () => {
    let config: unknown;
    const rpc = makeRpc({
      sendTransaction: (_tx, cfg) => {
        config = cfg;
        return { send: async () => "sig-xyz" };
      },
    });
    const sender = createWeb3SenderRpc(rpc);
    const sig = await sender.sendRawTransaction("BASE64", { skipPreflight: true });
    expect(sig).toBe("sig-xyz");
    expect(config).toMatchObject({ encoding: "base64", skipPreflight: true });
  });

  it("normalizes a signature status and converts bigint slot to number", async () => {
    const sender = createWeb3SenderRpc(makeRpc());
    const status = await sender.getSignatureStatus("sig");
    expect(status).toEqual({ confirmationStatus: "confirmed", err: null, slot: 5 });
  });

  it("returns null when the signature is unknown", async () => {
    const rpc = makeRpc({
      getSignatureStatuses: () => ({ send: async () => ({ value: [null] }) }),
    });
    const sender = createWeb3SenderRpc(rpc);
    expect(await sender.getSignatureStatus("sig")).toBeNull();
  });

  it("converts block height bigint to number", async () => {
    const sender = createWeb3SenderRpc(makeRpc());
    expect(await sender.getBlockHeight()).toBe(123);
  });

  it("forwards the abort signal", async () => {
    let sawSignal = false;
    const rpc = makeRpc({
      getBlockHeight: () => ({
        send: async (opts) => {
          sawSignal = Boolean(opts?.abortSignal);
          return 1n;
        },
      }),
    });
    const sender = createWeb3SenderRpc(rpc);
    await sender.getBlockHeight(new AbortController().signal);
    expect(sawSignal).toBe(true);
  });
});
