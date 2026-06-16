import { describe, expect, it, vi } from "vitest";
import { CircuitBreaker } from "../src/transport/circuit-breaker.js";

function clock(start = 0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("CircuitBreaker", () => {
  it("opens after the failure threshold", () => {
    const onChange = vi.fn();
    const c = clock();
    const cb = new CircuitBreaker({ failureThreshold: 3 }, c.now, onChange);
    expect(cb.allowsRequest()).toBe(true);
    cb.onFailure();
    cb.onFailure();
    expect(cb.currentState).toBe("closed");
    cb.onFailure();
    expect(cb.currentState).toBe("open");
    expect(cb.allowsRequest()).toBe(false);
    expect(onChange).toHaveBeenCalledWith("open");
  });

  it("resets the consecutive count on success", () => {
    const c = clock();
    const cb = new CircuitBreaker({ failureThreshold: 3 }, c.now);
    cb.onFailure();
    cb.onFailure();
    cb.onSuccess();
    expect(cb.failures).toBe(0);
    cb.onFailure();
    cb.onFailure();
    expect(cb.currentState).toBe("closed");
  });

  it("transitions open -> half-open after the reset timeout", () => {
    const c = clock();
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 }, c.now);
    cb.onFailure();
    expect(cb.currentState).toBe("open");
    c.advance(999);
    expect(cb.currentState).toBe("open");
    c.advance(1);
    expect(cb.currentState).toBe("half-open");
    expect(cb.allowsRequest()).toBe(true);
  });

  it("closes after enough half-open successes", () => {
    const c = clock();
    const cb = new CircuitBreaker(
      { failureThreshold: 1, resetTimeoutMs: 100, halfOpenSuccessThreshold: 2 },
      c.now,
    );
    cb.onFailure();
    c.advance(100);
    expect(cb.currentState).toBe("half-open");
    cb.onSuccess();
    expect(cb.currentState).toBe("half-open");
    cb.onSuccess();
    expect(cb.currentState).toBe("closed");
  });

  it("does not fire state-change callbacks on reads (pure observation)", () => {
    const onChange = vi.fn();
    const c = clock();
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 100 }, c.now, onChange);
    cb.onFailure();
    onChange.mockClear();
    c.advance(100);
    // Reading state after the timeout must not commit the half-open transition.
    expect(cb.currentState).toBe("half-open");
    expect(cb.allowsRequest()).toBe(true);
    expect(cb.currentState).toBe("half-open");
    expect(onChange).not.toHaveBeenCalled();
    // Recording a result commits it.
    cb.onSuccess();
    expect(onChange).toHaveBeenCalledWith("half-open");
  });

  it("re-opens immediately on a half-open failure", () => {
    const c = clock();
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 100 }, c.now);
    cb.onFailure();
    c.advance(100);
    expect(cb.currentState).toBe("half-open");
    cb.onFailure();
    expect(cb.currentState).toBe("open");
  });
});
