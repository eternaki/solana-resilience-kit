import { CircuitBreaker } from "../transport/circuit-breaker.js";
import type {
  CircuitBreakerConfig,
  CircuitState,
  EndpointConfig,
  EndpointHealth,
  FailureKind,
  MetricsSink,
  RpcTransport,
} from "../types/index.js";

/** Smoothing factor for the latency EWMA. Higher reacts faster to change. */
const EWMA_ALPHA = 0.3;

/** Runtime state and statistics for a single RPC endpoint. */
export class EndpointState {
  readonly url: string;
  readonly name: string;
  readonly weight: number;
  readonly transport: RpcTransport;

  private readonly breaker: CircuitBreaker;
  private avgLatency = 0;
  private lastLatency = 0;
  private requests = 0;
  private failures = 0;
  private cooldownUntil = 0;
  private hasSample = false;

  constructor(
    config: EndpointConfig,
    transport: RpcTransport,
    breakerConfig: CircuitBreakerConfig,
    private readonly now: () => number,
    metrics?: MetricsSink,
  ) {
    this.url = config.url;
    this.name = config.name ?? hostOf(config.url);
    this.weight = Math.max(1, config.weight ?? 1);
    this.transport = transport;
    this.breaker = new CircuitBreaker(breakerConfig, now, (state) =>
      metrics?.record({ type: "circuit", endpoint: this.name, state }),
    );
  }

  /** Whether this endpoint may serve a request right now. */
  isEligible(): boolean {
    return this.breaker.allowsRequest() && this.now() >= this.cooldownUntil;
  }

  get circuitState(): CircuitState {
    return this.breaker.currentState;
  }

  get averageLatency(): number {
    return this.avgLatency;
  }

  /** Whether at least one successful latency sample has been recorded. */
  get sampled(): boolean {
    return this.hasSample;
  }

  /** Record a successful request and fold its latency into the EWMA. */
  recordSuccess(latencyMs: number): void {
    this.requests += 1;
    this.lastLatency = latencyMs;
    this.avgLatency = this.hasSample
      ? EWMA_ALPHA * latencyMs + (1 - EWMA_ALPHA) * this.avgLatency
      : latencyMs;
    this.hasSample = true;
    this.breaker.onSuccess();
  }

  /**
   * Record a failed request. Rate-limit failures additionally place the
   * endpoint in a cooldown so the balancer routes around it until it recovers.
   */
  recordFailure(kind: FailureKind, latencyMs: number, retryAfterMs?: number): void {
    this.requests += 1;
    this.failures += 1;
    this.lastLatency = latencyMs;
    if (kind === "rate-limit") {
      const cooldown = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : 2_000;
      this.cooldownUntil = this.now() + cooldown;
    }
    this.breaker.onFailure();
  }

  /** Immutable point-in-time view used by `getHealth()` and the CLI. */
  snapshot(): EndpointHealth {
    const circuit = this.breaker.currentState;
    return {
      url: this.url,
      name: this.name,
      circuit,
      healthy: this.isEligible(),
      avgLatencyMs: Math.round(this.avgLatency),
      lastLatencyMs: Math.round(this.lastLatency),
      totalRequests: this.requests,
      totalFailures: this.failures,
      consecutiveFailures: this.breaker.failures,
      cooldownUntil: this.cooldownUntil,
    };
  }
}

/** Extracts a short label (`host`) from a URL, falling back to the raw string. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
