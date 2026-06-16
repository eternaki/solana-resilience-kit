/**
 * Core shared types for solana-resilience-kit.
 *
 * The {@link RpcTransport} signature is structurally identical to the transport
 * type exported by `@solana/web3.js` v2.0, which lets a resilient transport be
 * passed straight into `createSolanaRpcFromTransport(...)`.
 */

/** A single JSON-RPC request as handed to a transport by web3.js v2.0. */
export interface RpcRequest {
  readonly payload: unknown;
  readonly signal?: AbortSignal;
}

/**
 * Transport function compatible with web3.js v2.0
 * (`createSolanaRpcFromTransport`). Accepts a request, returns the parsed
 * JSON-RPC response.
 */
export type RpcTransport = <TResponse>(request: RpcRequest) => Promise<TResponse>;

/** Strategy used to pick which healthy endpoint serves the next request. */
export type LoadBalanceStrategy = "round-robin" | "weighted" | "least-latency" | "random";

/** Declarative description of one upstream RPC endpoint. */
export interface EndpointConfig {
  /** Full HTTP(S) URL of the RPC node. */
  readonly url: string;
  /** Human-friendly label used in metrics/logs. Defaults to the host. */
  readonly name?: string;
  /** Relative weight for the `weighted` strategy. Defaults to 1. */
  readonly weight?: number;
  /** Extra headers (e.g. API keys) merged into every request. */
  readonly headers?: Record<string, string>;
  /**
   * Pre-built transport for this endpoint. When omitted, the kit builds an
   * HTTP transport via the configured `transportFactory`. Mainly used for
   * tests and custom transports.
   */
  readonly transport?: RpcTransport;
}

/** Exponential-backoff-with-jitter parameters. */
export interface BackoffConfig {
  /** Delay before the first retry, in ms. Default 200. */
  readonly baseMs?: number;
  /** Upper bound on any single delay, in ms. Default 5000. */
  readonly maxMs?: number;
  /** Multiplier applied each attempt. Default 2. */
  readonly factor?: number;
  /** Jitter ratio in [0, 1]. Default 0.5 (full-ish jitter). */
  readonly jitter?: number;
}

/** Per-endpoint circuit-breaker tuning. */
export interface CircuitBreakerConfig {
  /** Consecutive failures before the circuit opens. Default 5. */
  readonly failureThreshold?: number;
  /** Time the circuit stays open before probing again, in ms. Default 10000. */
  readonly resetTimeoutMs?: number;
  /** Successful probes in half-open before fully closing. Default 2. */
  readonly halfOpenSuccessThreshold?: number;
}

/** Lifecycle state of an endpoint's circuit breaker. */
export type CircuitState = "closed" | "open" | "half-open";

/** Point-in-time health snapshot for one endpoint. */
export interface EndpointHealth {
  readonly url: string;
  readonly name: string;
  readonly circuit: CircuitState;
  /** Whether the endpoint is currently eligible to serve traffic. */
  readonly healthy: boolean;
  /** Exponentially-weighted moving average latency, in ms. */
  readonly avgLatencyMs: number;
  /** Last observed latency, in ms (0 if never sampled). */
  readonly lastLatencyMs: number;
  readonly totalRequests: number;
  readonly totalFailures: number;
  readonly consecutiveFailures: number;
  /** Epoch ms when the endpoint becomes eligible again (rate-limit cooldown). */
  readonly cooldownUntil: number;
}

/** Categories of failure the kit distinguishes for routing decisions. */
export type FailureKind =
  | "timeout"
  | "rate-limit"
  | "server-error"
  | "network"
  | "rpc-error"
  | "unknown";

/** Structured metric events emitted by the kit. */
export type MetricEvent =
  | {
      readonly type: "request";
      readonly endpoint: string;
      readonly method: string;
      readonly latencyMs: number;
      readonly ok: boolean;
      readonly failureKind?: FailureKind;
      readonly attempt: number;
    }
  | {
      readonly type: "retry";
      readonly endpoint: string;
      readonly method: string;
      readonly attempt: number;
      readonly failureKind: FailureKind;
      readonly delayMs: number;
    }
  | {
      readonly type: "circuit";
      readonly endpoint: string;
      readonly state: CircuitState;
    }
  | {
      readonly type: "failover";
      readonly from: string;
      readonly to: string;
      readonly method: string;
    }
  | {
      readonly type: "transaction";
      readonly outcome: "confirmed" | "failed" | "expired" | "timeout";
      readonly route: "rpc" | "jito";
      readonly attempts: number;
      readonly elapsedMs: number;
      readonly signature?: string;
    };

/** Sink that receives kit metric events. Implemented by observability exporters. */
export interface MetricsSink {
  record(event: MetricEvent): void;
}

/** Injectable environment for deterministic tests. */
export interface RuntimeDeps {
  /** Monotonic-ish clock; defaults to `Date.now`. */
  readonly now?: () => number;
  /** PRNG in [0, 1); defaults to `Math.random`. */
  readonly random?: () => number;
  /** Delay helper; defaults to `setTimeout`-based sleep. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}
