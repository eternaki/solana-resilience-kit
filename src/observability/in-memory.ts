import type { MetricEvent, MetricsSink } from "../types/index.js";

interface EndpointAgg {
  requests: number;
  failures: number;
  totalLatencyMs: number;
}

/** Aggregated view of everything the kit has emitted so far. */
export interface MetricsSnapshot {
  readonly requests: number;
  readonly failures: number;
  readonly retries: number;
  readonly failovers: number;
  readonly circuitChanges: number;
  readonly byEndpoint: Record<string, { requests: number; failures: number; avgLatencyMs: number }>;
  readonly byMethod: Record<string, number>;
  readonly failuresByKind: Record<string, number>;
  readonly transactions: {
    confirmed: number;
    failed: number;
    expired: number;
    timeout: number;
  };
}

/**
 * In-process metrics aggregator. Zero dependencies — handy for dashboards,
 * tests, or as a tee alongside an exporter. Call {@link snapshot} for a
 * point-in-time rollup.
 */
export class InMemoryMetrics implements MetricsSink {
  private requests = 0;
  private failures = 0;
  private retries = 0;
  private failovers = 0;
  private circuitChanges = 0;
  private readonly endpoints = new Map<string, EndpointAgg>();
  private readonly methods = new Map<string, number>();
  private readonly failureKinds = new Map<string, number>();
  private readonly tx = { confirmed: 0, failed: 0, expired: 0, timeout: 0 };

  record(event: MetricEvent): void {
    switch (event.type) {
      case "request": {
        this.requests += 1;
        bump(this.methods, event.method);
        const agg = this.endpoint(event.endpoint);
        agg.requests += 1;
        agg.totalLatencyMs += event.latencyMs;
        if (!event.ok) {
          this.failures += 1;
          agg.failures += 1;
          if (event.failureKind) bump(this.failureKinds, event.failureKind);
        }
        break;
      }
      case "retry":
        this.retries += 1;
        break;
      case "failover":
        this.failovers += 1;
        break;
      case "circuit":
        this.circuitChanges += 1;
        break;
      case "transaction":
        this.tx[event.outcome] += 1;
        break;
    }
  }

  snapshot(): MetricsSnapshot {
    const byEndpoint: MetricsSnapshot["byEndpoint"] = {};
    for (const [name, agg] of this.endpoints) {
      byEndpoint[name] = {
        requests: agg.requests,
        failures: agg.failures,
        avgLatencyMs: agg.requests > 0 ? Math.round(agg.totalLatencyMs / agg.requests) : 0,
      };
    }
    return {
      requests: this.requests,
      failures: this.failures,
      retries: this.retries,
      failovers: this.failovers,
      circuitChanges: this.circuitChanges,
      byEndpoint,
      byMethod: Object.fromEntries(this.methods),
      failuresByKind: Object.fromEntries(this.failureKinds),
      transactions: { ...this.tx },
    };
  }

  /** Reset all counters (useful between test cases). */
  reset(): void {
    this.requests = 0;
    this.failures = 0;
    this.retries = 0;
    this.failovers = 0;
    this.circuitChanges = 0;
    this.endpoints.clear();
    this.methods.clear();
    this.failureKinds.clear();
    this.tx.confirmed = 0;
    this.tx.failed = 0;
    this.tx.expired = 0;
    this.tx.timeout = 0;
  }

  private endpoint(name: string): EndpointAgg {
    let agg = this.endpoints.get(name);
    if (!agg) {
      agg = { requests: 0, failures: 0, totalLatencyMs: 0 };
      this.endpoints.set(name, agg);
    }
    return agg;
  }
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}
