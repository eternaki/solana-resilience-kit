import { TransportError } from "../errors.js";
import type { FailureKind, RpcRequest, RpcTransport } from "../types/index.js";
import type { FakeClock } from "./fake-clock.js";

/** A single programmed transport outcome. */
export type Behavior =
  | { readonly kind: "ok"; readonly result?: unknown; readonly latencyMs?: number }
  | {
      readonly kind: "fail";
      readonly failure: FailureKind;
      readonly latencyMs?: number;
      readonly retryAfterMs?: number;
      readonly statusCode?: number;
    };

/** Successful JSON-RPC envelope helper. */
export function ok(result: unknown = null, latencyMs = 10): Behavior {
  return { kind: "ok", result, latencyMs };
}

/** Failure outcome helper. */
export function fail(
  failure: FailureKind,
  opts: { latencyMs?: number; retryAfterMs?: number } = {},
): Behavior {
  return {
    kind: "fail",
    failure,
    latencyMs: opts.latencyMs ?? 10,
    retryAfterMs: opts.retryAfterMs,
  };
}

export interface MockTransportOptions {
  /** Endpoint label used in thrown {@link TransportError}s. */
  readonly endpoint?: string;
  /** Clock to advance by each call's `latencyMs` (so latency is observable). */
  readonly clock?: Pick<FakeClock, "advance">;
}

/**
 * Builds a deterministic transport from an explicit list (or generator) of
 * {@link Behavior}s. Once the script is exhausted the last behavior repeats,
 * which keeps tests concise.
 */
export function createMockTransport(
  script: Behavior[] | ((call: number) => Behavior),
  options: MockTransportOptions = {},
): RpcTransport & { calls: number } {
  const endpoint = options.endpoint ?? "mock://endpoint";
  let calls = 0;

  const transport = (async <TResponse>(request: RpcRequest): Promise<TResponse> => {
    if (request.signal?.aborted) {
      throw request.signal.reason ?? new Error("Aborted");
    }
    const behavior = Array.isArray(script)
      ? (script[Math.min(calls, script.length - 1)] ?? ok())
      : script(calls);
    calls += 1;
    transportRef.calls = calls;

    if (behavior.latencyMs && options.clock) options.clock.advance(behavior.latencyMs);

    if (behavior.kind === "fail") {
      throw new TransportError(`Simulated ${behavior.failure} at ${endpoint}`, {
        kind: behavior.failure,
        endpoint,
        statusCode: behavior.statusCode,
        retryAfterMs: behavior.retryAfterMs,
      });
    }

    const id = (request.payload as { id?: number } | null)?.id ?? 1;
    return { jsonrpc: "2.0", id, result: behavior.result ?? null } as TResponse;
  }) as RpcTransport & { calls: number };

  const transportRef = transport;
  transportRef.calls = 0;
  return transportRef;
}
