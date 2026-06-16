import type { FetchLike } from "../transport/http-transport.js";
import type { FeeEstimateOptions, FeeLevel, FeeProvider, PriorityFeeEstimate } from "./types.js";

/** Maps kit fee levels to Helius `priorityLevel` strings. */
const HELIUS_LEVEL: Record<FeeLevel, string> = {
  min: "Min",
  low: "Low",
  medium: "Medium",
  high: "High",
  veryHigh: "VeryHigh",
  max: "UnsafeMax",
};

export interface HttpFeeProviderOptions {
  /** Full RPC URL exposing `getPriorityFeeEstimate` (e.g. a Helius endpoint). */
  readonly url: string;
  /** Provider label for metrics. Default `helius`. */
  readonly name?: string;
  /** Extra headers (e.g. API key). */
  readonly headers?: Record<string, string>;
  /** Request timeout, ms. Default 5000. */
  readonly timeoutMs?: number;
  /** Custom fetch (tests / non-Node runtimes). */
  readonly fetchImpl?: FetchLike;
  /** Override level → provider-specific label mapping. */
  readonly levelMap?: Record<FeeLevel, string>;
}

/**
 * Fetches external fee estimates from a Helius-compatible
 * `getPriorityFeeEstimate` endpoint. Use inside a {@link FeeEstimatorChain}
 * with {@link LocalFeeEstimator} as the fallback.
 */
export class HttpFeeProvider implements FeeProvider {
  readonly name: string;
  private readonly url: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly doFetch: FetchLike;
  private readonly levelMap: Record<FeeLevel, string>;

  constructor(options: HttpFeeProviderOptions) {
    this.url = options.url;
    this.name = options.name ?? "helius";
    this.headers = { "content-type": "application/json", ...options.headers };
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.levelMap = options.levelMap ?? HELIUS_LEVEL;
    const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (!fetchImpl) throw new Error("No fetch implementation available for HttpFeeProvider");
    this.doFetch = fetchImpl;
  }

  async estimate(options: FeeEstimateOptions = {}): Promise<PriorityFeeEstimate> {
    const level = options.level ?? "medium";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const body = {
        jsonrpc: "2.0",
        id: 1,
        method: "getPriorityFeeEstimate",
        params: [
          {
            accountKeys: options.accountKeys ?? [],
            options: { priorityLevel: this.levelMap[level], evaluateEmptySlotAsZero: true },
          },
        ],
      };
      const res = await this.doFetch(this.url, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Fee provider ${this.name} returned HTTP ${res.status}`);
      const parsed = JSON.parse(await res.text()) as {
        result?: { priorityFeeEstimate?: number };
        error?: { message?: string };
      };
      if (parsed.error) throw new Error(parsed.error.message ?? "Fee provider error");
      const fee = parsed.result?.priorityFeeEstimate;
      if (typeof fee !== "number" || !Number.isFinite(fee)) {
        throw new Error(`Fee provider ${this.name} returned no estimate`);
      }
      return { microLamports: Math.ceil(fee), source: this.name, level };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
}
