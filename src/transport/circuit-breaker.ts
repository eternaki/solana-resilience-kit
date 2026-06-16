import type { CircuitBreakerConfig, CircuitState } from "../types/index.js";

const DEFAULTS: Required<CircuitBreakerConfig> = {
  failureThreshold: 5,
  resetTimeoutMs: 10_000,
  halfOpenSuccessThreshold: 2,
};

/**
 * Classic three-state circuit breaker.
 *
 * - `closed`: requests flow; consecutive failures are counted. Reaching
 *   `failureThreshold` trips the breaker to `open`.
 * - `open`: requests are rejected fast. After `resetTimeoutMs` the breaker
 *   becomes eligible to probe (`half-open`).
 * - `half-open`: a limited number of trial requests are allowed; enough
 *   successes close the breaker, any failure re-opens it.
 *
 * The clock is injected so tests can advance time deterministically. Read
 * accessors ({@link currentState}, {@link allowsRequest}) are **pure** — the
 * `open → half-open` transition is only committed when a request result is
 * recorded via {@link onSuccess} / {@link onFailure}, so observing health never
 * mutates state.
 */
export class CircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private halfOpenSuccesses = 0;
  private openedAt = 0;

  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly halfOpenSuccessThreshold: number;

  constructor(
    config: CircuitBreakerConfig = {},
    private readonly now: () => number = Date.now,
    private readonly onStateChange?: (state: CircuitState) => void,
  ) {
    this.failureThreshold = config.failureThreshold ?? DEFAULTS.failureThreshold;
    this.resetTimeoutMs = config.resetTimeoutMs ?? DEFAULTS.resetTimeoutMs;
    this.halfOpenSuccessThreshold =
      config.halfOpenSuccessThreshold ?? DEFAULTS.halfOpenSuccessThreshold;
  }

  /** Effective state, treating an elapsed `open` as `half-open`. Pure (no mutation). */
  get currentState(): CircuitState {
    if (this.state === "open" && this.isResetDue()) return "half-open";
    return this.state;
  }

  get failures(): number {
    return this.consecutiveFailures;
  }

  /** Whether a request may be attempted right now. Pure (no mutation). */
  allowsRequest(): boolean {
    return this.currentState !== "open";
  }

  /** Record a successful request, possibly closing the breaker. */
  onSuccess(): void {
    this.commitHalfOpenIfDue();
    if (this.state === "half-open") {
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.halfOpenSuccessThreshold) this.reset();
      return;
    }
    this.consecutiveFailures = 0;
  }

  /** Record a failed request, possibly opening the breaker. */
  onFailure(): void {
    this.commitHalfOpenIfDue();
    if (this.state === "half-open") {
      this.trip();
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) this.trip();
  }

  private isResetDue(): boolean {
    return this.now() - this.openedAt >= this.resetTimeoutMs;
  }

  /** Commit the lazy `open → half-open` transition when probing is due. */
  private commitHalfOpenIfDue(): void {
    if (this.state === "open" && this.isResetDue()) {
      this.halfOpenSuccesses = 0;
      this.transition("half-open");
    }
  }

  private trip(): void {
    this.openedAt = this.now();
    this.halfOpenSuccesses = 0;
    this.transition("open");
  }

  private reset(): void {
    this.consecutiveFailures = 0;
    this.halfOpenSuccesses = 0;
    this.transition("closed");
  }

  private transition(next: CircuitState): void {
    if (this.state === next) return;
    this.state = next;
    this.onStateChange?.(next);
  }
}
