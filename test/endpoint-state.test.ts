import { describe, expect, it } from "vitest";
import { hostOf } from "../src/health/endpoint-state.js";
import { makeEndpointState } from "./helpers.js";

describe("EndpointState", () => {
  it("derives a name from the URL host", () => {
    const e = makeEndpointState("https://rpc.example.com:8899/path");
    expect(e.snapshot().name).toBe("rpc.example.com:8899");
  });

  it("seeds and then smooths latency via EWMA", () => {
    const e = makeEndpointState("http://a");
    e.recordSuccess(100);
    expect(e.averageLatency).toBe(100); // first sample seeds the average
    e.recordSuccess(200);
    // 0.3*200 + 0.7*100 = 130
    expect(Math.round(e.averageLatency)).toBe(130);
    const snap = e.snapshot();
    expect(snap.totalRequests).toBe(2);
    expect(snap.lastLatencyMs).toBe(200);
    expect(snap.totalFailures).toBe(0);
  });

  it("places the endpoint in cooldown on a rate-limit failure", () => {
    let t = 1000;
    const e = makeEndpointState("http://a", { now: () => t });
    e.recordFailure("rate-limit", 5, 3000);
    expect(e.isEligible()).toBe(false);
    expect(e.snapshot().cooldownUntil).toBe(4000);
    t = 4000;
    expect(e.isEligible()).toBe(true);
  });

  it("uses a default cooldown when no retry-after is supplied", () => {
    const t = 0;
    const e = makeEndpointState("http://a", { now: () => t });
    e.recordFailure("rate-limit", 5);
    expect(e.snapshot().cooldownUntil).toBe(2000);
  });

  it("becomes ineligible when the circuit opens", () => {
    const e = makeEndpointState("http://a", { breaker: { failureThreshold: 2 } });
    e.recordFailure("server-error", 5);
    expect(e.isEligible()).toBe(true);
    e.recordFailure("server-error", 5);
    expect(e.isEligible()).toBe(false);
    expect(e.snapshot().circuit).toBe("open");
    expect(e.snapshot().consecutiveFailures).toBe(2);
  });
});

describe("hostOf", () => {
  it("returns host for valid URLs", () => {
    expect(hostOf("https://api.mainnet-beta.solana.com")).toBe("api.mainnet-beta.solana.com");
  });
  it("falls back to the raw string for invalid URLs", () => {
    expect(hostOf("not a url")).toBe("not a url");
  });
});
