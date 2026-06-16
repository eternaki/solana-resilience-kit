import type { FailureKind } from "./types/index.js";

/** Base class for every error thrown by the kit. */
export class ResilienceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/**
 * Thrown when a single transport request fails. Carries the failure category
 * so the retry/circuit logic can decide whether the error is retryable.
 */
export class TransportError extends ResilienceError {
  readonly kind: FailureKind;
  readonly endpoint: string;
  readonly statusCode?: number;
  /** Server-advised cooldown (from a `Retry-After` header), in ms. */
  retryAfterMs?: number;
  override readonly cause?: unknown;

  constructor(
    message: string,
    options: {
      kind: FailureKind;
      endpoint: string;
      statusCode?: number;
      retryAfterMs?: number;
      cause?: unknown;
    },
  ) {
    super(message);
    this.kind = options.kind;
    this.endpoint = options.endpoint;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
    this.cause = options.cause;
  }

  /** Whether retrying this error against another endpoint can plausibly help. */
  get retryable(): boolean {
    return (
      this.kind === "timeout" ||
      this.kind === "rate-limit" ||
      this.kind === "server-error" ||
      this.kind === "network"
    );
  }
}

/** Thrown when every endpoint has been exhausted for a single request. */
export class AllEndpointsFailedError extends ResilienceError {
  readonly attempts: number;
  readonly errors: TransportError[];

  constructor(attempts: number, errors: TransportError[]) {
    const detail = errors.map((e) => `${e.endpoint}: ${e.kind} (${e.message})`).join("; ");
    super(`All RPC endpoints failed after ${attempts} attempt(s): ${detail}`);
    this.attempts = attempts;
    this.errors = errors;
  }
}

/** Thrown when no endpoint is currently eligible (all circuits open / cooling down). */
export class NoHealthyEndpointError extends ResilienceError {
  constructor(total: number) {
    super(`No healthy RPC endpoint available (all ${total} endpoint(s) are open or cooling down)`);
  }
}

/** Thrown when a transaction could not be confirmed within the deadline. */
export class TransactionConfirmationError extends ResilienceError {
  readonly outcome: "expired" | "timeout" | "failed";
  readonly signature?: string;
  readonly attempts: number;

  constructor(
    message: string,
    options: {
      outcome: "expired" | "timeout" | "failed";
      attempts: number;
      signature?: string;
    },
  ) {
    super(message);
    this.outcome = options.outcome;
    this.attempts = options.attempts;
    this.signature = options.signature;
  }
}

/** Thrown for invalid kit configuration (caught early at construction time). */
export class ConfigurationError extends ResilienceError {}
