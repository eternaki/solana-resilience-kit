/**
 * Plug-and-play wallet integration. Import from `solana-resilience-kit/wallet`.
 */
export {
  ResilientWallet,
  type ResilientWalletOptions,
  type SignAndSendOptions,
  type SigningWallet,
  type TransactionSerializer,
  wrapWallet,
} from "./resilient-wallet.js";
export { createWeb3Serializer, type Web3SerializerDeps } from "./web3-serializer.js";
