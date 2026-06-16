/** Commitment levels, ordered processed < confirmed < finalized. */
export type Commitment = "processed" | "confirmed" | "finalized";

/** Normalized signature status (subset of `getSignatureStatuses`). */
export interface SignatureStatus {
  readonly confirmationStatus?: Commitment;
  readonly err: unknown | null;
  readonly slot?: number;
}

/**
 * Minimal RPC surface the reliable sender needs, decoupled from web3.js so it
 * can be unit-tested with fakes. Use `createWeb3SenderRpc` to adapt a web3.js
 * v2.0 `Rpc`.
 */
export interface SenderRpc {
  sendRawTransaction(
    base64Tx: string,
    options: { skipPreflight?: boolean },
    signal?: AbortSignal,
  ): Promise<string>;
  getSignatureStatus(signature: string, signal?: AbortSignal): Promise<SignatureStatus | null>;
  getBlockHeight(signal?: AbortSignal): Promise<number>;
}

/** Transaction routing path. */
export type SendRoute = "rpc" | "jito";

/** A signed, serialized transaction ready to broadcast. */
export interface SignedTransaction {
  /** Base64-encoded wire transaction. */
  readonly base64Tx: string;
  /** The transaction signature (caller derives it before sending). */
  readonly signature: string;
  /** Last block height at which the transaction's blockhash is valid. */
  readonly lastValidBlockHeight: number;
}

export interface SendOptions {
  /** Preferred route. `jito` falls back to `rpc` if the Jito submit fails. */
  readonly route?: SendRoute;
  readonly signal?: AbortSignal;
}

/** Outcome of a confirmed (or attempted) send. */
export interface SendResult {
  readonly signature: string;
  readonly outcome: "confirmed";
  readonly route: SendRoute;
  /** Number of broadcast attempts made before confirmation. */
  readonly attempts: number;
  readonly elapsedMs: number;
  readonly slot?: number;
}
