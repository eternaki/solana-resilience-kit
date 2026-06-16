import { getBase64EncodedWireTransaction, getSignatureFromTransaction } from "@solana/web3.js";
import type { TransactionSerializer } from "./resilient-wallet.js";

/** The signed-transaction shape accepted by web3.js v2.0 serialization. */
type Web3SignedTransaction = Parameters<typeof getBase64EncodedWireTransaction>[0];

export interface Web3SerializerDeps {
  /** Override the base64 wire encoder (defaults to web3.js v2.0). */
  readonly encode?: (tx: Web3SignedTransaction) => string;
  /** Override signature extraction (defaults to web3.js v2.0). */
  readonly getSignature?: (tx: Web3SignedTransaction) => string;
}

/**
 * Serializer for web3.js v2.0 transactions, ready to hand to
 * {@link ResilientWallet}. Uses `getBase64EncodedWireTransaction` and
 * `getSignatureFromTransaction` from web3.js by default; both are injectable
 * for testing.
 */
export function createWeb3Serializer(
  deps: Web3SerializerDeps = {},
): TransactionSerializer<Web3SignedTransaction> {
  const encode =
    deps.encode ?? (getBase64EncodedWireTransaction as (tx: Web3SignedTransaction) => string);
  const getSignature =
    deps.getSignature ?? (getSignatureFromTransaction as (tx: Web3SignedTransaction) => string);
  return {
    serialize(signed) {
      return { base64Tx: encode(signed), signature: getSignature(signed) };
    },
  };
}
