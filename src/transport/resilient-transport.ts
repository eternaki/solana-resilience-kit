import { AllEndpointsFailedError, NoHealthyEndpointError, TransportError } from "../errors.js";
import { EndpointState } from "../health/endpoint-state.js";
import type {
  BackoffConfig,
  CircuitBreakerConfig,
  EndpointConfig,
  EndpointHealth,
  LoadBalanceStrategy,
  MetricsSink,
  RpcRequest,
  RpcTransport,
  RuntimeDeps,
} from "../types/index.js";
import { Backoff } from "../util/backoff.js";
import { type ResolvedRuntime, resolveRuntime } from "../util/runtime.js";
import { type FetchLike, createHttpTransport } from "./http-transport.js";
import { LoadBalancer } from "./load-balancer.js";

export interface ResilientTransportConfig {
  /** RPC endpoints, as bare URLs or full {@link EndpointConfig} objects. */
  readonly endpoints: ReadonlyArray<string | EndpointConfig>;
  /** Routing strategy. Default `least-latency`. */
  readonly strategy?: LoadBalanceStrategy;
  /** Retries after the first attempt (each may hit a different endpoint). Default 3. */
  readonly maxRetries?: number;
  /** Exponential-backoff tuning between retries. */
  readonly backoff?: BackoffConfig;
  /** Per-endpoint circuit-breaker tuning. */
  readonly circuitBreaker?: CircuitBreakerConfig;
  /** Per-request timeout in ms. Default 15000. */
  readonly requestTimeoutMs?: number;
  /** Sink for structured metric events. */
  readonly metrics?: MetricsSink;
  /** Injectable clock/PRNG/sleep for deterministic tests. */
  readonly runtime?: RuntimeDeps;
  /** Override the per-endpoint transport builder (defaults to HTTP). */
  readonly transportFactory?: (endpoint: EndpointConfig) => RpcTransport;
  /** Custom `fetch` passed to the default HTTP transport. */
  readonly fetchImpl?: FetchLike;
}

/**
 * A web3.js v2.0 transport that spreads traffic across many RPC endpoints with
 * health-aware load balancing, per-endpoint circuit breakers, exponential
 * backoff, and automatic failover. Pass {@link ResilientTransport.transport}
 * to `createSolanaRpcFromTransport(...)`.
 */
export class ResilientTransport {
  private readonly states: EndpointState[];
  private readonly balancer: LoadBalancer;
  private readonly backoff: Backoff;
  private readonly runtime: ResolvedRuntime;
  private readonly maxRetries: number;
  private readonly metrics?: MetricsSink;

  /** The transport function to hand to web3.js v2.0. Bound to this instance. */
  readonly transport: RpcTransport;

  constructor(config: ResilientTransportConfig) {
    if (!config.endpoints || config.endpoints.length === 0) {
      throw new TransportError("At least one endpoint is required", {
        kind: "unknown",
        endpoint: "<none>",
      });
    }
    this.runtime = resolveRuntime(config.runtime);
    this.maxRetries = config.maxRetries ?? 3;
    this.metrics = config.metrics;
    this.backoff = new Backoff(config.backoff);
    this.balancer = new LoadBalancer(config.strategy ?? "least-latency", this.runtime.random);

    const breakerConfig: CircuitBreakerConfig = config.circuitBreaker ?? {};
    const factory =
      config.transportFactory ??
      ((endpoint: EndpointConfig) =>
        createHttpTransport(endpoint, {
          requestTimeoutMs: config.requestTimeoutMs,
          fetchImpl: config.fetchImpl,
        }));

    this.states = config.endpoints.map((entry) => {
      const endpoint: EndpointConfig = typeof entry === "string" ? { url: entry } : entry;
      const transport = endpoint.transport ?? factory(endpoint);
      return new EndpointState(endpoint, transport, breakerConfig, this.runtime.now, this.metrics);
    });

    this.transport = this.send.bind(this);
  }

  /** Current health snapshot for every configured endpoint. */
  getHealth(): EndpointHealth[] {
    return this.states.map((s) => s.snapshot());
  }

  /** Number of endpoints currently eligible to serve traffic. */
  get healthyCount(): number {
    return this.states.filter((s) => s.isEligible()).length;
  }

  private async send<TResponse>(request: RpcRequest): Promise<TResponse> {
    const method = extractMethod(request.payload);
    const tried = new Set<string>();
    const errors: TransportError[] = [];
    let previousEndpoint: string | undefined;

    const totalAttempts = this.maxRetries + 1;
    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      // Prefer an endpoint not yet tried this request; otherwise fall back to
      // re-using any still-eligible endpoint (so a single endpoint, or one that
      // recovered after backoff, is retried up to maxRetries).
      const endpoint = this.balancer.pick(this.states, tried) ?? this.balancer.pick(this.states);
      if (!endpoint) {
        if (errors.length > 0) throw new AllEndpointsFailedError(attempt - 1, errors);
        throw new NoHealthyEndpointError(this.states.length);
      }
      tried.add(endpoint.url);

      if (previousEndpoint && previousEndpoint !== endpoint.name) {
        this.metrics?.record({
          type: "failover",
          from: previousEndpoint,
          to: endpoint.name,
          method,
        });
      }
      previousEndpoint = endpoint.name;

      const startedAt = this.runtime.now();
      try {
        const result = await endpoint.transport<TResponse>(request);
        const latency = this.runtime.now() - startedAt;
        endpoint.recordSuccess(latency);
        this.metrics?.record({
          type: "request",
          endpoint: endpoint.name,
          method,
          latencyMs: latency,
          ok: true,
          attempt,
        });
        return result;
      } catch (cause) {
        const latency = this.runtime.now() - startedAt;
        const err = toTransportError(cause, endpoint.url);
        endpoint.recordFailure(err.kind, latency, err.retryAfterMs);
        this.metrics?.record({
          type: "request",
          endpoint: endpoint.name,
          method,
          latencyMs: latency,
          ok: false,
          failureKind: err.kind,
          attempt,
        });

        // Non-retryable (auth, bad request, ordinary RPC errors): fail fast.
        if (!err.retryable) throw err;
        errors.push(err);

        if (attempt < totalAttempts) {
          const delay = this.delayFor(attempt, err);
          this.metrics?.record({
            type: "retry",
            endpoint: endpoint.name,
            method,
            attempt,
            failureKind: err.kind,
            delayMs: delay,
          });
          await this.runtime.sleep(delay, request.signal);
        }
      }
    }

    throw new AllEndpointsFailedError(totalAttempts, errors);
  }

  /** Respect a server-advised `Retry-After` over computed backoff when larger. */
  private delayFor(attempt: number, err: TransportError): number {
    const base = this.backoff.delayFor(attempt, this.runtime.random);
    if (err.kind === "rate-limit" && err.retryAfterMs && err.retryAfterMs > base) {
      return err.retryAfterMs;
    }
    return base;
  }
}

/** Convenience factory mirroring the kit's other `create*` helpers. */
export function createResilientTransport(config: ResilientTransportConfig): ResilientTransport {
  return new ResilientTransport(config);
}

function toTransportError(cause: unknown, endpoint: string): TransportError {
  if (cause instanceof TransportError) return cause;
  return new TransportError(cause instanceof Error ? cause.message : String(cause), {
    kind: "unknown",
    endpoint,
    cause,
  });
}

/** Best-effort extraction of the JSON-RPC method name for metrics/logging. */
export function extractMethod(payload: unknown): string {
  if (Array.isArray(payload)) {
    const first = payload[0] as { method?: unknown } | undefined;
    return typeof first?.method === "string" ? `batch:${first.method}` : "batch";
  }
  const method = (payload as { method?: unknown } | null)?.method;
  return typeof method === "string" ? method : "unknown";
}
