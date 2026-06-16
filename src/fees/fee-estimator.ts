import { percentile } from "./percentile.js";
import {
  type FeeEstimateOptions,
  type FeeLevel,
  type FeeProvider,
  LEVEL_PERCENTILE,
  type PrioritizationFeeRpc,
  type PriorityFeeEstimate,
} from "./types.js";

export interface LocalFeeEstimatorOptions {
  /** Floor applied to every estimate, micro-lamports/CU. Default 1. */
  readonly minMicroLamports?: number;
  /** Ceiling applied to every estimate, micro-lamports/CU. Default 5_000_000. */
  readonly maxMicroLamports?: number;
  /** Default level when none is supplied per-call. Default `medium`. */
  readonly defaultLevel?: FeeLevel;
  /** Drop zero-fee samples before computing the percentile. Default true. */
  readonly ignoreZeros?: boolean;
}

/**
 * Estimates priority fees from the cluster's own recent prioritization fees
 * (`getRecentPrioritizationFees`). No external dependency, always available.
 */
export class LocalFeeEstimator implements FeeProvider {
  readonly name = "local";
  private readonly min: number;
  private readonly max: number;
  private readonly defaultLevel: FeeLevel;
  private readonly ignoreZeros: boolean;

  constructor(
    private readonly rpc: PrioritizationFeeRpc,
    options: LocalFeeEstimatorOptions = {},
  ) {
    this.min = options.minMicroLamports ?? 1;
    this.max = options.maxMicroLamports ?? 5_000_000;
    this.defaultLevel = options.defaultLevel ?? "medium";
    this.ignoreZeros = options.ignoreZeros ?? true;
  }

  async estimate(options: FeeEstimateOptions = {}): Promise<PriorityFeeEstimate> {
    const level = options.level ?? this.defaultLevel;
    const samples = await this.rpc.getRecentPrioritizationFees(options.accountKeys, options.signal);
    let fees = samples.map((s) => s.prioritizationFee);
    if (this.ignoreZeros) {
      const nonZero = fees.filter((f) => f > 0);
      if (nonZero.length > 0) fees = nonZero;
    }
    const raw = percentile(fees, LEVEL_PERCENTILE[level]);
    const microLamports = clamp(Math.ceil(raw), this.min, this.max);
    return { microLamports, source: this.name, level };
  }
}

/**
 * Tries providers in order, returning the first successful estimate. Lets you
 * prefer an external provider (e.g. Helius) but fall back to local estimation
 * when it is unreachable.
 */
export class FeeEstimatorChain implements FeeProvider {
  readonly name = "chain";

  constructor(private readonly providers: readonly FeeProvider[]) {
    if (providers.length === 0) {
      throw new Error("FeeEstimatorChain requires at least one provider");
    }
  }

  async estimate(options?: FeeEstimateOptions): Promise<PriorityFeeEstimate> {
    let lastError: unknown;
    for (const provider of this.providers) {
      try {
        return await provider.estimate(options);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("All fee providers failed");
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
