import type { MetricEvent, MetricsSink } from "../types/index.js";

/**
 * Minimal StatsD client surface, satisfied by `hot-shots` and other Datadog
 * clients. Tags are passed as a string array (`["endpoint:foo"]`).
 */
export interface StatsDLike {
  increment(stat: string, value?: number, tags?: string[]): void;
  histogram(stat: string, value: number, tags?: string[]): void;
}

export interface DatadogMetricsOptions {
  /** Metric name prefix. Default `solana.rpc`. */
  readonly prefix?: string;
  /** Extra tags added to every metric (e.g. `["env:prod"]`). */
  readonly globalTags?: string[];
}

/**
 * Exports kit metrics to Datadog via a StatsD/DogStatsD client (e.g.
 * `hot-shots`). The client is injected so the kit takes no hard dependency on
 * any Datadog library.
 */
export class DatadogMetrics implements MetricsSink {
  private readonly prefix: string;
  private readonly globalTags: string[];

  constructor(
    private readonly client: StatsDLike,
    options: DatadogMetricsOptions = {},
  ) {
    this.prefix = options.prefix ?? "solana.rpc";
    this.globalTags = options.globalTags ?? [];
  }

  record(event: MetricEvent): void {
    switch (event.type) {
      case "request": {
        const tags = [`endpoint:${event.endpoint}`, `method:${event.method}`, `ok:${event.ok}`];
        if (event.failureKind) tags.push(`failure_kind:${event.failureKind}`);
        this.emit("requests", 1, tags);
        this.client.histogram(this.name("request.latency"), event.latencyMs, this.tag(tags));
        break;
      }
      case "retry":
        this.emit("retries", 1, [
          `endpoint:${event.endpoint}`,
          `failure_kind:${event.failureKind}`,
        ]);
        break;
      case "failover":
        this.emit("failovers", 1, [`from:${event.from}`, `to:${event.to}`]);
        break;
      case "circuit":
        this.emit("circuit_changes", 1, [`endpoint:${event.endpoint}`, `state:${event.state}`]);
        break;
      case "transaction":
        this.emit("transactions", 1, [`outcome:${event.outcome}`, `route:${event.route}`]);
        break;
    }
  }

  private emit(stat: string, value: number, tags: string[]): void {
    this.client.increment(this.name(stat), value, this.tag(tags));
  }

  private name(stat: string): string {
    return `${this.prefix}.${stat}`;
  }

  private tag(tags: string[]): string[] {
    return this.globalTags.length > 0 ? [...this.globalTags, ...tags] : tags;
  }
}
