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
