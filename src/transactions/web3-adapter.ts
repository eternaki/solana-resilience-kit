import type { Commitment, SenderRpc, SignatureStatus } from "./types.js";

/**
 * Structural subset of a web3.js v2.0 `Rpc` used by {@link createWeb3SenderRpc}.
 * Declared structurally so the kit does not hard-depend on web3.js internal
 * branded types.
 */
export interface Web3RpcLike {
  sendTransaction(
    base64Tx: string,
    config: { encoding: "base64"; skipPreflight?: boolean; preflightCommitment?: Commitment },
  ): { send(options?: { abortSignal?: AbortSignal }): Promise<string> };
  getSignatureStatuses(signatures: string[]): {
    send(options?: { abortSignal?: AbortSignal }): Promise<{
      value: Array<{ confirmationStatus?: Commitment | null; err: unknown; slot: bigint } | null>;
    }>;
  };
  getBlockHeight(config?: { commitment?: Commitment }): {
    send(options?: { abortSignal?: AbortSignal }): Promise<bigint>;
  };
}

/**
 * Adapts a web3.js v2.0 `Rpc` (typically one created from a
 * {@link ResilientTransport}) into the {@link SenderRpc} the reliable sender
 * needs.
 */
export function createWeb3SenderRpc(
  rpc: Web3RpcLike,
  options: { preflightCommitment?: Commitment } = {},
): SenderRpc {
  return {
    async sendRawTransaction(base64Tx, sendOpts, signal) {
      return rpc
        .sendTransaction(base64Tx, {
          encoding: "base64",
          skipPreflight: sendOpts.skipPreflight,
          preflightCommitment: options.preflightCommitment,
        })
        .send(signal ? { abortSignal: signal } : undefined);
    },
    async getSignatureStatus(signature, signal): Promise<SignatureStatus | null> {
      const { value } = await rpc
        .getSignatureStatuses([signature])
        .send(signal ? { abortSignal: signal } : undefined);
      const status = value[0];
      if (!status) return null;
      return {
        confirmationStatus: status.confirmationStatus ?? undefined,
        err: status.err,
        slot: typeof status.slot === "bigint" ? Number(status.slot) : status.slot,
      };
    },
    async getBlockHeight(signal) {
      const height = await rpc.getBlockHeight().send(signal ? { abortSignal: signal } : undefined);
      return Number(height);
    },
  };
}
