import type { BackoffConfig } from "../types/index.js";

const DEFAULTS: Required<BackoffConfig> = {
  baseMs: 200,
  maxMs: 5000,
  factor: 2,
  jitter: 0.5,
};

/** Computes exponential backoff delays with bounded jitter. */
export class Backoff {
  private readonly base: number;
  private readonly max: number;
  private readonly factor: number;
  private readonly jitter: number;

  constructor(config: BackoffConfig = {}) {
    this.base = config.baseMs ?? DEFAULTS.baseMs;
    this.max = config.maxMs ?? DEFAULTS.maxMs;
    this.factor = config.factor ?? DEFAULTS.factor;
    this.jitter = clamp(config.jitter ?? DEFAULTS.jitter, 0, 1);
  }

  /**
   * Delay (ms) before retry `attempt` (1-based). The exponential term is
   * `base * factor^(attempt-1)`, clamped to `max`, then a random fraction up to
   * `jitter` of that value is subtracted to spread out concurrent clients.
   *
   * @param attempt 1-based retry number.
   * @param rand PRNG in [0, 1); injected for deterministic tests.
   */
  delayFor(attempt: number, rand: () => number = Math.random): number {
    const n = Math.max(1, Math.floor(attempt));
    const raw = this.base * this.factor ** (n - 1);
    const capped = Math.min(raw, this.max);
    const jitterAmount = capped * this.jitter * rand();
    return Math.round(capped - jitterAmount);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
