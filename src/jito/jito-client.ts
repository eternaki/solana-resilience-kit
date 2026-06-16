import type { FetchLike } from "../transport/http-transport.js";
import { JITO_BLOCK_ENGINES, JITO_TIP_ACCOUNTS } from "./tip-accounts.js";

export interface JitoClientOptions {
  /** Block-engine base URL. Default the global mainnet endpoint. */
  readonly blockEngineUrl?: string;
  /** UUID auth header value for rate-limited access (optional). */
  readonly uuid?: string;
  /** Request timeout, ms. Default 10000. */
  readonly timeoutMs?: number;
  /** Custom fetch (tests / non-Node runtimes). */
  readonly fetchImpl?: FetchLike;
}

export type BundleStatus = "Invalid" | "Pending" | "Failed" | "Landed";

/**
 * Minimal client for the Jito Block Engine HTTP API. Submits transactions and
 * bundles for MEV-protected, leader-targeted inclusion. Pairs with the reliable
 * sender's `jito` route, which falls back to ordinary RPC if Jito is
 * unavailable.
 *
 * @see https://docs.jito.wtf/lowlatencytxnsend/
 */
export class JitoClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly headers: Record<string, string>;
  private readonly doFetch: FetchLike;

  constructor(options: JitoClientOptions = {}) {
    this.baseUrl = (options.blockEngineUrl ?? JITO_BLOCK_ENGINES.mainnet).replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.headers = { "content-type": "application/json" };
    if (options.uuid) this.headers["x-jito-auth"] = options.uuid;
    const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (!fetchImpl) throw new Error("No fetch implementation available for JitoClient");
    this.doFetch = fetchImpl;
  }

  /**
   * Submit a single base64-encoded transaction via Jito. Returns the
   * transaction signature. The transaction must include a tip transfer to a
   * Jito tip account (see {@link getTipAccounts} / pickTipAccount).
   */
  async sendTransaction(base64Tx: string, signal?: AbortSignal): Promise<string> {
    return this.rpc<string>(
      "/api/v1/transactions",
      "sendTransaction",
      [base64Tx, { encoding: "base64" }],
      signal,
    );
  }

  /**
   * Submit a bundle of base64-encoded transactions (max 5) for atomic,
   * sequential, all-or-nothing inclusion. Returns the bundle id.
   */
  async sendBundle(base64Txs: readonly string[], signal?: AbortSignal): Promise<string> {
    if (base64Txs.length === 0) throw new Error("Cannot send an empty bundle");
    if (base64Txs.length > 5) throw new Error("Jito bundles are limited to 5 transactions");
    return this.rpc<string>(
      "/api/v1/bundles",
      "sendBundle",
      [base64Txs, { encoding: "base64" }],
      signal,
    );
  }

  /** Fetch live tip accounts, falling back to the bundled constant on error. */
  async getTipAccounts(signal?: AbortSignal): Promise<readonly string[]> {
    try {
      const accounts = await this.rpc<string[]>("/api/v1/bundles", "getTipAccounts", [], signal);
      return accounts.length > 0 ? accounts : JITO_TIP_ACCOUNTS;
    } catch {
      return JITO_TIP_ACCOUNTS;
    }
  }

  /** Look up the status of previously-submitted bundles. */
  async getBundleStatuses(
    bundleIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<Array<{ bundle_id: string; status?: BundleStatus }>> {
    const res = await this.rpc<{ value: Array<{ bundle_id: string; status?: BundleStatus }> }>(
      "/api/v1/bundles",
      "getBundleStatuses",
      [bundleIds],
      signal,
    );
    return res?.value ?? [];
  }

  private async rpc<T>(
    path: string,
    method: string,
    params: unknown[],
    signal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await this.doFetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Jito ${method} returned HTTP ${res.status}`);
      const parsed = JSON.parse(await res.text()) as {
        result?: T;
        error?: { message?: string; code?: number };
      };
      if (parsed.error) {
        throw new Error(parsed.error.message ?? `Jito ${method} error ${parsed.error.code}`);
      }
      if (parsed.result === undefined) throw new Error(`Jito ${method} returned no result`);
      return parsed.result as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
