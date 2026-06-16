/**
 * solana-resilience-kit — systems-grade RPC & transaction reliability for
 * Solana dApps, built for web3.js v2.0.
 *
 * @packageDocumentation
 */

// Errors
export {
  AllEndpointsFailedError,
  ConfigurationError,
  NoHealthyEndpointError,
  ResilienceError,
  TransactionConfirmationError,
  TransportError,
} from "./errors.js";

// Transport layer
export { CircuitBreaker } from "./transport/circuit-breaker.js";
export {
  createHttpTransport,
  type FetchLike,
  type FetchResponse,
  type HttpTransportOptions,
  parseRetryAfter,
} from "./transport/http-transport.js";
export { LoadBalancer } from "./transport/load-balancer.js";
export {
  createResilientTransport,
  extractMethod,
  ResilientTransport,
  type ResilientTransportConfig,
} from "./transport/resilient-transport.js";

// Health
export { EndpointState, hostOf } from "./health/endpoint-state.js";

// web3.js v2.0 convenience
export { createResilientRpc, type ResilientRpc } from "./rpc.js";

// Transactions
export {
  createReliableSender,
  ReliableSender,
  type ReliableSenderOptions,
} from "./transactions/reliable-sender.js";
export type {
  Commitment,
  SendOptions,
  SendResult,
  SendRoute,
  SenderRpc,
  SignatureStatus,
  SignedTransaction,
} from "./transactions/types.js";
export { createWeb3SenderRpc, type Web3RpcLike } from "./transactions/web3-adapter.js";

// Fees
export {
  FeeEstimatorChain,
  HttpFeeProvider,
  type HttpFeeProviderOptions,
  LocalFeeEstimator,
  type LocalFeeEstimatorOptions,
} from "./fees/index.js";
export type {
  FeeEstimateOptions,
  FeeLevel,
  FeeProvider,
  PriorityFeeEstimate,
  PrioritizationFeeRpc,
  PrioritizationFeeSample,
} from "./fees/types.js";

// Jito / MEV
export {
  type BundleStatus,
  JITO_BLOCK_ENGINES,
  JITO_TIP_ACCOUNTS,
  JitoClient,
  type JitoClientOptions,
  pickTipAccount,
} from "./jito/index.js";

// Utilities
export { Backoff } from "./util/backoff.js";

// Types
export type {
  BackoffConfig,
  CircuitBreakerConfig,
  CircuitState,
  EndpointConfig,
  EndpointHealth,
  FailureKind,
  LoadBalanceStrategy,
  MetricEvent,
  MetricsSink,
  RpcRequest,
  RpcTransport,
  RuntimeDeps,
} from "./types/index.js";
