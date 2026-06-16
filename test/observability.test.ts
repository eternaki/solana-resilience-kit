import type { Meter } from "@opentelemetry/api";
import { describe, expect, it } from "vitest";
import { CompositeMetrics } from "../src/observability/composite.js";
import { DatadogMetrics, type StatsDLike } from "../src/observability/datadog.js";
import { InMemoryMetrics } from "../src/observability/in-memory.js";
import { OpenTelemetryMetrics } from "../src/observability/opentelemetry.js";
import type { MetricEvent } from "../src/types/index.js";

const sample: MetricEvent[] = [
  { type: "request", endpoint: "a", method: "getSlot", latencyMs: 10, ok: true, attempt: 1 },
  {
    type: "request",
    endpoint: "a",
    method: "getSlot",
    latencyMs: 30,
    ok: false,
    failureKind: "timeout",
    attempt: 2,
  },
  {
    type: "retry",
    endpoint: "a",
    method: "getSlot",
    attempt: 1,
    failureKind: "timeout",
    delayMs: 100,
  },
  { type: "failover", from: "a", to: "b", method: "getSlot" },
  { type: "circuit", endpoint: "a", state: "open" },
  { type: "transaction", outcome: "confirmed", route: "jito", attempts: 2, elapsedMs: 500 },
  { type: "transaction", outcome: "expired", route: "rpc", attempts: 5, elapsedMs: 60000 },
];

describe("InMemoryMetrics", () => {
  it("aggregates every event type", () => {
    const m = new InMemoryMetrics();
    for (const e of sample) m.record(e);
    const snap = m.snapshot();
    expect(snap.requests).toBe(2);
    expect(snap.failures).toBe(1);
    expect(snap.retries).toBe(1);
    expect(snap.failovers).toBe(1);
    expect(snap.circuitChanges).toBe(1);
    expect(snap.byEndpoint.a).toEqual({ requests: 2, failures: 1, avgLatencyMs: 20 });
    expect(snap.byMethod.getSlot).toBe(2);
    expect(snap.failuresByKind.timeout).toBe(1);
    expect(snap.transactions).toEqual({ confirmed: 1, failed: 0, expired: 1, timeout: 0 });
  });

  it("resets counters", () => {
    const m = new InMemoryMetrics();
    m.record(sample[0] as MetricEvent);
    m.reset();
    expect(m.snapshot().requests).toBe(0);
    expect(m.snapshot().byEndpoint).toEqual({});
  });
});

describe("DatadogMetrics", () => {
  function fakeClient() {
    const increments: Array<{ stat: string; value?: number; tags?: string[] }> = [];
    const histograms: Array<{ stat: string; value: number; tags?: string[] }> = [];
    const client: StatsDLike = {
      increment: (stat, value, tags) => increments.push({ stat, value, tags }),
      histogram: (stat, value, tags) => histograms.push({ stat, value, tags }),
    };
    return { client, increments, histograms };
  }

  it("emits prefixed metrics with tags", () => {
    const { client, increments, histograms } = fakeClient();
    const dd = new DatadogMetrics(client, { prefix: "sol", globalTags: ["env:test"] });
    for (const e of sample) dd.record(e);
    expect(increments.some((i) => i.stat === "sol.requests")).toBe(true);
    expect(increments.find((i) => i.stat === "sol.requests")?.tags).toContain("env:test");
    expect(histograms[0]?.stat).toBe("sol.request.latency");
    expect(increments.some((i) => i.stat === "sol.transactions")).toBe(true);
    expect(increments.some((i) => i.stat === "sol.failovers")).toBe(true);
  });

  it("uses the default prefix and no global tags", () => {
    const { client, increments } = fakeClient();
    const dd = new DatadogMetrics(client);
    dd.record(sample[0] as MetricEvent);
    expect(increments[0]?.stat).toBe("solana.rpc.requests");
    expect(increments[0]?.tags).not.toContain("env:test");
  });
});

describe("OpenTelemetryMetrics", () => {
  function fakeMeter() {
    const adds: Array<{ name: string; value: number; attrs?: object }> = [];
    const records: Array<{ name: string; value: number }> = [];
    const meter = {
      createCounter: (name: string) => ({
        add: (value: number, attrs?: object) => adds.push({ name, value, attrs }),
      }),
      createHistogram: (name: string) => ({
        record: (value: number) => records.push({ name, value }),
      }),
    } as unknown as Meter;
    return { meter, adds, records };
  }

  it("creates instruments and records events", () => {
    const { meter, adds, records } = fakeMeter();
    const otel = new OpenTelemetryMetrics(meter, { prefix: "srk" });
    for (const e of sample) otel.record(e);
    expect(adds.some((a) => a.name === "srk.requests")).toBe(true);
    expect(adds.some((a) => a.name === "srk.retries")).toBe(true);
    expect(adds.some((a) => a.name === "srk.failovers")).toBe(true);
    expect(adds.some((a) => a.name === "srk.circuit_changes")).toBe(true);
    expect(adds.some((a) => a.name === "srk.transactions")).toBe(true);
    expect(records.some((r) => r.name === "srk.request.latency")).toBe(true);
  });
});

describe("CompositeMetrics", () => {
  it("forwards events to every sink", () => {
    const a = new InMemoryMetrics();
    const b = new InMemoryMetrics();
    const composite = new CompositeMetrics(a, b);
    composite.record(sample[0] as MetricEvent);
    expect(a.snapshot().requests).toBe(1);
    expect(b.snapshot().requests).toBe(1);
  });
});
