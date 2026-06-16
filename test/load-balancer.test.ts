import { describe, expect, it } from "vitest";
import { LoadBalancer } from "../src/transport/load-balancer.js";
import { makeEndpointState } from "./helpers.js";

describe("LoadBalancer", () => {
  it("round-robin cycles through eligible endpoints", () => {
    const lb = new LoadBalancer("round-robin");
    const a = makeEndpointState("http://a");
    const b = makeEndpointState("http://b");
    const c = makeEndpointState("http://c");
    const seq = [lb.pick([a, b, c]), lb.pick([a, b, c]), lb.pick([a, b, c]), lb.pick([a, b, c])];
    expect(seq.map((e) => e?.url)).toEqual(["http://a", "http://b", "http://c", "http://a"]);
  });

  it("excludes already-tried endpoints", () => {
    const lb = new LoadBalancer("round-robin");
    const a = makeEndpointState("http://a");
    const b = makeEndpointState("http://b");
    const pick = lb.pick([a, b], new Set(["http://a"]));
    expect(pick?.url).toBe("http://b");
  });

  it("returns null when all endpoints are excluded", () => {
    const lb = new LoadBalancer("round-robin");
    const a = makeEndpointState("http://a");
    expect(lb.pick([a], new Set(["http://a"]))).toBeNull();
  });

  it("returns null when there are no endpoints", () => {
    const lb = new LoadBalancer("random");
    expect(lb.pick([])).toBeNull();
  });

  it("skips ineligible (open-circuit) endpoints", () => {
    const lb = new LoadBalancer("round-robin");
    const a = makeEndpointState("http://a", { breaker: { failureThreshold: 1 } });
    const b = makeEndpointState("http://b");
    a.recordFailure("server-error", 5); // opens a's circuit
    expect(lb.pick([a, b])?.url).toBe("http://b");
    expect(lb.pick([a, b])?.url).toBe("http://b");
  });

  it("least-latency prefers the fastest endpoint, probing unsampled first", () => {
    const lb = new LoadBalancer("least-latency");
    const fast = makeEndpointState("http://fast");
    const slow = makeEndpointState("http://slow");
    const fresh = makeEndpointState("http://fresh");
    fast.recordSuccess(20);
    slow.recordSuccess(200);
    // fresh has never been sampled -> probed first
    expect(lb.pick([fast, slow, fresh])?.url).toBe("http://fresh");
    fresh.recordSuccess(50);
    // now fast is the lowest latency
    expect(lb.pick([fast, slow, fresh])?.url).toBe("http://fast");
  });

  it("weighted routing honours weights (deterministic RNG)", () => {
    let r = 0;
    const lb = new LoadBalancer("weighted", () => r);
    const a = makeEndpointState("http://a", { weight: 1 });
    const b = makeEndpointState("http://b", { weight: 9 });
    // total weight 10; r=0 lands in a's slice
    r = 0;
    expect(lb.pick([a, b])?.url).toBe("http://a");
    // r=0.5 -> 5/10 -> past a (1), into b
    r = 0.5;
    expect(lb.pick([a, b])?.url).toBe("http://b");
  });

  it("random selection uses the injected PRNG", () => {
    const lb = new LoadBalancer("random", () => 0.99);
    const a = makeEndpointState("http://a");
    const b = makeEndpointState("http://b");
    expect(lb.pick([a, b])?.url).toBe("http://b");
  });

  it("returns the single candidate directly", () => {
    const lb = new LoadBalancer("weighted");
    const a = makeEndpointState("http://only");
    expect(lb.pick([a])?.url).toBe("http://only");
  });
});
