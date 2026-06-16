import type { Counter, Histogram, Meter } from "@opentelemetry/api";
import type { MetricEvent, MetricsSink } from "../types/index.js";

export interface OpenTelemetryMetricsOptions {
  /** Metric name prefix. Default `solana_rpc`. */
  readonly prefix?: string;
}

/**
 * Exports kit metrics to OpenTelemetry. Pass a `Meter` from your configured
 * OTel SDK (`@opentelemetry/api` is an optional peer dependency — only the
 * types are imported here, so there is no hard runtime coupling).
 *
 * Emits:
 *  - `<prefix>.requests` (counter, attrs: endpoint, method, ok)
 *  - `<prefix>.request.latency` (histogram ms, attrs: endpoint, method)
 *  - `<prefix>.retries` / `<prefix>.failovers` / `<prefix>.circuit_changes` (counters)
 *  - `<prefix>.transactions` (counter, attrs: outcome, route)
 */
export class OpenTelemetryMetrics implements MetricsSink {
  private readonly requestCounter: Counter;
  private readonly latency: Histogram;
  private readonly retryCounter: Counter;
  private readonly failoverCounter: Counter;
  private readonly circuitCounter: Counter;
  private readonly txCounter: Counter;

  constructor(meter: Meter, options: OpenTelemetryMetricsOptions = {}) {
    const p = options.prefix ?? "solana_rpc";
    this.requestCounter = meter.createCounter(`${p}.requests`, {
      description: "RPC requests served through the resilient transport",
    });
    this.latency = meter.createHistogram(`${p}.request.latency`, {
      description: "RPC request latency",
      unit: "ms",
    });
    this.retryCounter = meter.createCounter(`${p}.retries`);
    this.failoverCounter = meter.createCounter(`${p}.failovers`);
    this.circuitCounter = meter.createCounter(`${p}.circuit_changes`);
    this.txCounter = meter.createCounter(`${p}.transactions`);
  }

  record(event: MetricEvent): void {
    switch (event.type) {
      case "request":
        this.requestCounter.add(1, {
          endpoint: event.endpoint,
          method: event.method,
          ok: event.ok,
          ...(event.failureKind ? { failure_kind: event.failureKind } : {}),
        });
        this.latency.record(event.latencyMs, {
          endpoint: event.endpoint,
          method: event.method,
        });
        break;
      case "retry":
        this.retryCounter.add(1, { endpoint: event.endpoint, failure_kind: event.failureKind });
        break;
      case "failover":
        this.failoverCounter.add(1, { from: event.from, to: event.to });
        break;
      case "circuit":
        this.circuitCounter.add(1, { endpoint: event.endpoint, state: event.state });
        break;
      case "transaction":
        this.txCounter.add(1, { outcome: event.outcome, route: event.route });
        break;
    }
  }
}
