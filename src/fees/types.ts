/** Priority-fee aggressiveness level, mapped to a latency/cost tradeoff. */
export type FeeLevel = "min" | "low" | "medium" | "high" | "veryHigh" | "max";

/** A resolved priority-fee estimate, in micro-lamports per compute unit. */
export interface PriorityFeeEstimate {
  /** Suggested priority fee, micro-lamports per compute unit. */
  readonly microLamports: number;
  /** Which provider produced the estimate (`local`, `helius`, …). */
  readonly source: string;
  /** The level the estimate was computed for. */
  readonly level: FeeLevel;
}

export interface FeeEstimateOptions {
  /** Writable accounts the transaction touches, used for fee locality. */
  readonly accountKeys?: readonly string[];
  /** Desired aggressiveness. Default `medium`. */
  readonly level?: FeeLevel;
  /** Abort signal forwarded to any network call. */
  readonly signal?: AbortSignal;
}

/** A source of priority-fee estimates. */
export interface FeeProvider {
  readonly name: string;
  estimate(options?: FeeEstimateOptions): Promise<PriorityFeeEstimate>;
}

/** One sample returned by `getRecentPrioritizationFees`. */
export interface PrioritizationFeeSample {
  readonly slot: number;
  readonly prioritizationFee: number;
}

/** Minimal RPC surface the local estimator depends on (web3.js-agnostic). */
export interface PrioritizationFeeRpc {
  getRecentPrioritizationFees(
    accountKeys?: readonly string[],
    signal?: AbortSignal,
  ): Promise<readonly PrioritizationFeeSample[]>;
}

/** Maps a {@link FeeLevel} to a percentile in [0, 100]. */
export const LEVEL_PERCENTILE: Record<FeeLevel, number> = {
  min: 0,
  low: 25,
  medium: 50,
  high: 75,
  veryHigh: 90,
  max: 100,
};
