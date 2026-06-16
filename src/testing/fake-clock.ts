import type { RuntimeDeps } from "../types/index.js";

/**
 * Deterministic clock for tests. `sleep` advances virtual time and resolves
 * immediately, so backoff/retry logic runs without real delays while
 * `now()`-based latency measurements stay exact.
 */
export class FakeClock {
  private t: number;

  constructor(start = 0) {
    this.t = start;
  }

  now = (): number => this.t;

  /** Advance virtual time by `ms`. */
  advance(ms: number): void {
    this.t += ms;
  }

  /** A `sleep` that advances time instantly (no real timer). */
  sleep = (ms: number, signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error("Aborted"));
    this.advance(ms);
    return Promise.resolve();
  };

  /** Build {@link RuntimeDeps} for this clock with an optional seeded PRNG. */
  asRuntime(random?: () => number): RuntimeDeps {
    return { now: this.now, sleep: this.sleep, random: random ?? (() => 0.5) };
  }
}

/**
 * Tiny deterministic PRNG (mulberry32) so probabilistic simulations are
 * reproducible across runs.
 */
export function seededRandom(seed = 1): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
