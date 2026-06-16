import type { MetricEvent, MetricsSink } from "../types/index.js";

/**
 * Fans a single metric stream out to several sinks (e.g. keep an
 * {@link InMemoryMetrics} for the CLI while also exporting to Datadog).
 */
export class CompositeMetrics implements MetricsSink {
  private readonly sinks: MetricsSink[];

  constructor(...sinks: MetricsSink[]) {
    this.sinks = sinks;
  }

  record(event: MetricEvent): void {
    for (const sink of this.sinks) sink.record(event);
  }
}
