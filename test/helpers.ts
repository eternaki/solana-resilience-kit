import { EndpointState } from "../src/health/endpoint-state.js";
import type { CircuitBreakerConfig, RpcTransport } from "../src/types/index.js";

/** A transport that always succeeds; used where the transport is never called. */
export const noopTransport: RpcTransport = async () => ({}) as never;

/**
 * Await a promise expected to reject and return the thrown error with a loose
 * type so tests can assert on error-specific fields without casting each time.
 */
// biome-ignore lint/suspicious/noExplicitAny: ergonomic error assertions in tests
export async function rejection(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("Expected promise to reject, but it resolved");
}

/** Build an {@link EndpointState} for balancer/health unit tests. */
export function makeEndpointState(
  url: string,
  opts: {
    weight?: number;
    now?: () => number;
    breaker?: CircuitBreakerConfig;
    transport?: RpcTransport;
  } = {},
): EndpointState {
  return new EndpointState(
    { url, weight: opts.weight },
    opts.transport ?? noopTransport,
    opts.breaker ?? {},
    opts.now ?? Date.now,
  );
}
