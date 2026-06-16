import type { ReliableSender } from "../transactions/reliable-sender.js";
import type { SendResult, SendRoute } from "../transactions/types.js";

/** A wallet capable of signing a transaction of type `T` (web3.js-agnostic). */
export interface SigningWallet<T> {
  signTransaction(transaction: T): Promise<T>;
}

/** Turns a signed transaction of type `T` into wire bytes + its signature. */
export interface TransactionSerializer<T> {
  serialize(signed: T): { base64Tx: string; signature: string };
}

export interface ResilientWalletOptions<T> {
  /** Any wallet that can sign (e.g. a wallet-adapter or a web3.js v2 signer). */
  readonly wallet: SigningWallet<T>;
  /** The resilience layer used to broadcast & confirm. */
  readonly sender: ReliableSender;
  /** How to serialize the signed transaction (see {@link createWeb3Serializer}). */
  readonly serializer: TransactionSerializer<T>;
  /** Default route for sends from this wallet. */
  readonly defaultRoute?: SendRoute;
}

export interface SignAndSendOptions {
  /** Block height after which the transaction's blockhash is invalid. */
  readonly lastValidBlockHeight: number;
  readonly route?: SendRoute;
  readonly signal?: AbortSignal;
}

/**
 * Plug-and-play bridge between a standard Solana wallet and the resilience
 * layer. Sign with whatever wallet the user already has, then broadcast and
 * confirm through the kit's load-balanced transport / Jito routing — no change
 * to the wallet itself.
 *
 * @typeParam T Transaction type understood by the wallet and serializer.
 */
export class ResilientWallet<T> {
  private readonly wallet: SigningWallet<T>;
  private readonly sender: ReliableSender;
  private readonly serializer: TransactionSerializer<T>;
  private readonly defaultRoute?: SendRoute;

  constructor(options: ResilientWalletOptions<T>) {
    this.wallet = options.wallet;
    this.sender = options.sender;
    this.serializer = options.serializer;
    this.defaultRoute = options.defaultRoute;
  }

  /** Sign `transaction` with the wallet, then broadcast & confirm reliably. */
  async signAndSend(transaction: T, options: SignAndSendOptions): Promise<SendResult> {
    const signed = await this.wallet.signTransaction(transaction);
    const { base64Tx, signature } = this.serializer.serialize(signed);
    return this.sender.sendAndConfirm(
      { base64Tx, signature, lastValidBlockHeight: options.lastValidBlockHeight },
      { route: options.route ?? this.defaultRoute, signal: options.signal },
    );
  }
}

/** Convenience factory. */
export function wrapWallet<T>(options: ResilientWalletOptions<T>): ResilientWallet<T> {
  return new ResilientWallet(options);
}
