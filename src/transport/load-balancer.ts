import type { EndpointState } from "../health/endpoint-state.js";
import type { LoadBalanceStrategy } from "../types/index.js";

/**
 * Selects which endpoint serves the next request according to the configured
 * strategy. Endpoints whose circuit is open, that are cooling down from a
 * rate-limit, or that were already tried for the current request (`exclude`)
 * are never returned.
 */
export class LoadBalancer {
  private cursor = 0;

  constructor(
    private readonly strategy: LoadBalanceStrategy,
    private readonly random: () => number = Math.random,
  ) {}

  /**
   * Pick the next eligible endpoint, or `null` when none are available.
   *
   * @param endpoints All configured endpoints.
   * @param exclude Endpoint URLs already attempted for this request.
   */
  pick(endpoints: readonly EndpointState[], exclude?: ReadonlySet<string>): EndpointState | null {
    const candidates = endpoints.filter((e) => e.isEligible() && !(exclude?.has(e.url) ?? false));
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0] ?? null;

    switch (this.strategy) {
      case "round-robin":
        return this.roundRobin(candidates);
      case "weighted":
        return this.weighted(candidates);
      case "least-latency":
        return this.leastLatency(candidates);
      case "random":
        return this.uniformRandom(candidates);
    }
  }

  private roundRobin(candidates: readonly EndpointState[]): EndpointState {
    const choice = candidates[this.cursor % candidates.length];
    this.cursor = (this.cursor + 1) % Number.MAX_SAFE_INTEGER;
    return choice as EndpointState;
  }

  private uniformRandom(candidates: readonly EndpointState[]): EndpointState {
    const idx = Math.floor(this.random() * candidates.length);
    return candidates[Math.min(idx, candidates.length - 1)] as EndpointState;
  }

  private weighted(candidates: readonly EndpointState[]): EndpointState {
    const total = candidates.reduce((sum, e) => sum + e.weight, 0);
    let threshold = this.random() * total;
    for (const candidate of candidates) {
      threshold -= candidate.weight;
      if (threshold < 0) return candidate;
    }
    return candidates[candidates.length - 1] as EndpointState;
  }

  private leastLatency(candidates: readonly EndpointState[]): EndpointState {
    // Endpoints that have never been sampled (avg 0) are tried first so the
    // balancer gathers latency data before committing to the fastest known one.
    let best = candidates[0] as EndpointState;
    let bestScore = score(best);
    for (let i = 1; i < candidates.length; i++) {
      const candidate = candidates[i] as EndpointState;
      const s = score(candidate);
      if (s < bestScore) {
        best = candidate;
        bestScore = s;
      }
    }
    return best;
  }
}

/** Unprobed endpoints (avg latency 0) sort ahead of everything else. */
function score(endpoint: EndpointState): number {
  const avg = endpoint.averageLatency;
  return avg === 0 ? -1 : avg;
}
