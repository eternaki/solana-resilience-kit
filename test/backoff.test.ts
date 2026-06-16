import { describe, expect, it } from "vitest";
import { Backoff } from "../src/util/backoff.js";

describe("Backoff", () => {
  it("grows exponentially with no jitter", () => {
    const b = new Backoff({ baseMs: 100, factor: 2, jitter: 0 });
    expect(b.delayFor(1, () => 0)).toBe(100);
    expect(b.delayFor(2, () => 0)).toBe(200);
    expect(b.delayFor(3, () => 0)).toBe(400);
    expect(b.delayFor(4, () => 0)).toBe(800);
  });

  it("caps at maxMs", () => {
    const b = new Backoff({ baseMs: 100, factor: 10, maxMs: 500, jitter: 0 });
    expect(b.delayFor(5, () => 0)).toBe(500);
  });

  it("subtracts up to the jitter fraction", () => {
    const b = new Backoff({ baseMs: 1000, factor: 1, jitter: 0.5 });
    // rand=1 -> subtract full 50%
    expect(b.delayFor(1, () => 1)).toBe(500);
    // rand=0 -> subtract nothing
    expect(b.delayFor(1, () => 0)).toBe(1000);
  });

  it("clamps an out-of-range jitter into [0,1]", () => {
    const tooHigh = new Backoff({ baseMs: 100, factor: 1, jitter: 5 });
    expect(tooHigh.delayFor(1, () => 1)).toBe(0); // jitter clamped to 1
    const negative = new Backoff({ baseMs: 100, factor: 1, jitter: -5 });
    expect(negative.delayFor(1, () => 1)).toBe(100); // jitter clamped to 0
  });

  it("treats attempt < 1 as attempt 1", () => {
    const b = new Backoff({ baseMs: 100, factor: 2, jitter: 0 });
    expect(b.delayFor(0, () => 0)).toBe(100);
    expect(b.delayFor(-3, () => 0)).toBe(100);
  });

  it("applies sane defaults", () => {
    const b = new Backoff();
    expect(b.delayFor(1, () => 0)).toBe(200);
  });
});
