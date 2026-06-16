import { describe, expect, it } from "vitest";
import { AllEndpointsFailedError, NoHealthyEndpointError, TransportError } from "../src/errors.js";
import { FakeClock, seededRandom } from "../src/testing/fake-clock.js";
import { createMockTransport, fail, ok } from "../src/testing/mock-transport.js";
import { createResilientTransport } from "../src/transport/resilient-transport.js";
import type { MetricEvent } from "../src/types/index.js";
import { rejection } from "./helpers.js";

const payload = { payload: { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] } };

function setup() {
  const clock = new FakeClock();
  const events: MetricEvent[] = [];
  const metrics = { record: (e: MetricEvent) => events.push(e) };
  const runtime = clock.asRuntime(seededRandom(7));
  return { clock, events, metrics, runtime };
}

describe("ResilientTransport", () => {
  it("returns the first endpoint's successful result", async () => {
    const { clock, runtime, metrics, events } = setup();
    const rt = createResilientTransport({
      endpoints: [
        { url: "http://a", transport: createMockTransport([ok({ slot: 99 })], { clock }) },
      ],
      runtime,
      metrics,
    });
    const res = await rt.transport<{ result: { slot: number } }>(payload);
    expect(res.result.slot).toBe(99);
    expect(events.filter((e) => e.type === "request" && e.ok)).toHaveLength(1);
  });

  it("fails over to a healthy endpoint and records the failover", async () => {
    const { clock, runtime, metrics, events } = setup();
    const rt = createResilientTransport({
      strategy: "round-robin",
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport([fail("server-error")], { clock, endpoint: "a" }),
        },
        {
          url: "http://b",
          transport: createMockTransport([ok({ slot: 7 })], { clock, endpoint: "b" }),
        },
      ],
      runtime,
      metrics,
    });
    const res = await rt.transport<{ result: { slot: number } }>(payload);
    expect(res.result.slot).toBe(7);
    const failover = events.find((e) => e.type === "failover");
    expect(failover).toMatchObject({ from: "a", to: "b", method: "getSlot" });
    expect(events.some((e) => e.type === "retry")).toBe(true);
  });

  it("throws immediately on a non-retryable error", async () => {
    const { clock, runtime } = setup();
    const rt = createResilientTransport({
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport([fail("rpc-error")], { clock, endpoint: "a" }),
        },
        { url: "http://b", transport: createMockTransport([ok()], { clock }) },
      ],
      strategy: "round-robin",
      runtime,
    });
    const err = await rejection(rt.transport(payload));
    expect(err).toBeInstanceOf(TransportError);
    expect(err.kind).toBe("rpc-error");
  });

  it("throws AllEndpointsFailedError after exhausting all attempts (reusing endpoints)", async () => {
    const { clock, runtime } = setup();
    const rt = createResilientTransport({
      strategy: "round-robin",
      maxRetries: 3, // 4 attempts across 2 endpoints -> endpoints get reused
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport([fail("server-error")], { clock, endpoint: "a" }),
        },
        {
          url: "http://b",
          transport: createMockTransport([fail("network")], { clock, endpoint: "b" }),
        },
      ],
      runtime,
    });
    const err = await rejection(rt.transport(payload));
    expect(err).toBeInstanceOf(AllEndpointsFailedError);
    expect(err.errors).toHaveLength(4);
  });

  it("retries a single endpoint after backoff", async () => {
    const { clock, runtime } = setup();
    const rt = createResilientTransport({
      maxRetries: 3,
      circuitBreaker: { failureThreshold: 10 }, // stays closed across the failure
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport([fail("server-error"), ok({ slot: 5 })], {
            clock,
            endpoint: "a",
          }),
        },
      ],
      runtime,
    });
    const res = await rt.transport<{ result: { slot: number } }>(payload);
    expect(res.result.slot).toBe(5);
  });

  it("caps attempts at maxRetries + 1", async () => {
    const { clock, runtime } = setup();
    const rt = createResilientTransport({
      strategy: "round-robin",
      maxRetries: 1, // 2 total attempts even though 3 endpoints exist
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport([fail("server-error")], { clock, endpoint: "a" }),
        },
        {
          url: "http://b",
          transport: createMockTransport([fail("server-error")], { clock, endpoint: "b" }),
        },
        {
          url: "http://c",
          transport: createMockTransport([fail("server-error")], { clock, endpoint: "c" }),
        },
      ],
      runtime,
    });
    const err = await rejection(rt.transport(payload));
    expect(err).toBeInstanceOf(AllEndpointsFailedError);
    expect(err.attempts).toBe(2);
    expect(err.errors).toHaveLength(2);
  });

  it("respects a Retry-After delay over computed backoff", async () => {
    const { clock, runtime, events } = setup();
    const rt = createResilientTransport({
      strategy: "round-robin",
      backoff: { baseMs: 100, jitter: 0 },
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport(
            [{ kind: "fail", failure: "rate-limit", retryAfterMs: 9000, latencyMs: 5 }],
            {
              clock,
              endpoint: "a",
            },
          ),
        },
        { url: "http://b", transport: createMockTransport([ok()], { clock }) },
      ],
      runtime,
      metrics: { record: (e) => events.push(e) },
    });
    await rt.transport(payload);
    const retry = events.find((e) => e.type === "retry");
    expect(retry).toMatchObject({ delayMs: 9000, failureKind: "rate-limit" });
  });

  it("reports NoHealthyEndpointError when all circuits are open", async () => {
    const { clock, runtime } = setup();
    const rt = createResilientTransport({
      endpoints: [
        {
          url: "http://a",
          transport: createMockTransport([fail("server-error")], { clock, endpoint: "a" }),
        },
      ],
      circuitBreaker: { failureThreshold: 1, resetTimeoutMs: 60_000 },
      runtime,
    });
    // First call opens the circuit.
    await rt.transport(payload).catch(() => {});
    expect(rt.healthyCount).toBe(0);
    // Second call finds nothing eligible.
    const err = await rejection(rt.transport(payload));
    expect(err).toBeInstanceOf(NoHealthyEndpointError);
  });

  it("exposes a health snapshot", async () => {
    const { clock, runtime } = setup();
    const rt = createResilientTransport({
      endpoints: [{ url: "http://a", transport: createMockTransport([ok({}, 25)], { clock }) }],
      runtime,
    });
    await rt.transport(payload);
    const [health] = rt.getHealth();
    expect(health?.name).toBe("a");
    expect(health?.totalRequests).toBe(1);
    expect(health?.avgLatencyMs).toBe(25);
    expect(health?.healthy).toBe(true);
  });

  it("rejects construction without endpoints", () => {
    expect(() => createResilientTransport({ endpoints: [] })).toThrow(TransportError);
  });

  it("accepts bare URL strings and builds HTTP transports lazily", () => {
    const rt = createResilientTransport({
      endpoints: ["https://api.mainnet-beta.solana.com"],
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ result: 1 }),
      }),
    });
    expect(rt.getHealth()).toHaveLength(1);
    expect(rt.getHealth()[0]?.name).toBe("api.mainnet-beta.solana.com");
  });
});
