import { TransportError } from "../errors.js";
import type { EndpointConfig, FailureKind, RpcRequest, RpcTransport } from "../types/index.js";

/** Minimal `fetch` shape so the kit can run on Node 20+, browsers, and tests. */
export type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<FetchResponse>;

export interface FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface HttpTransportOptions {
  readonly requestTimeoutMs?: number;
  readonly fetchImpl?: FetchLike;
}

/** JSON-RPC error codes that indicate a node-health problem worth failing over. */
const RETRYABLE_RPC_CODES = new Set<number>([
  -32429, // too many requests (some validators)
  -32005, // node is behind / unhealthy
  -32004, // block not available / node lagging
]);

/**
 * Builds a single-endpoint HTTP transport compatible with web3.js v2.0.
 *
 * Successful JSON-RPC responses (including ordinary program errors) are
 * returned untouched so the caller's RPC client parses them. Transport-level
 * problems — timeouts, 429s, 5xx, network errors, and known node-health RPC
 * error codes — are thrown as {@link TransportError} so the resilient layer can
 * retry and fail over.
 */
export function createHttpTransport(
  endpoint: EndpointConfig,
  options: HttpTransportOptions = {},
): RpcTransport {
  const timeoutMs = options.requestTimeoutMs ?? 15_000;
  const doFetch = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (!doFetch) {
    throw new TransportError("No fetch implementation available", {
      kind: "network",
      endpoint: endpoint.url,
    });
  }
  const headers = {
    "content-type": "application/json",
    ...endpoint.headers,
  };

  return async <TResponse>(request: RpcRequest): Promise<TResponse> => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new DOMException("Timeout", "TimeoutError")),
      timeoutMs,
    );
    const onExternalAbort = () => controller.abort(request.signal?.reason);
    request.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const response = await doFetch(endpoint.url, {
        method: "POST",
        headers,
        body: JSON.stringify(request.payload),
        signal: controller.signal,
      });
      if (!response.ok) throw httpError(response, endpoint.url);
      // Read the body inside the timeout window: a server that sends headers
      // fast but streams the body slowly must not escape `requestTimeoutMs`.
      const raw = await response.text();
      const parsed = safeParse(raw, endpoint.url);
      assertHealthyRpcResult(parsed, endpoint.url);
      return parsed as TResponse;
    } catch (cause) {
      // Preserve already-classified transport errors (HTTP status, node-health).
      if (cause instanceof TransportError) throw cause;
      // Distinguish a caller-initiated cancel from a timeout/network failure.
      if (request.signal?.aborted) throw request.signal.reason ?? cause;
      const kind: FailureKind = isTimeout(cause) ? "timeout" : "network";
      throw new TransportError(describe(cause), { kind, endpoint: endpoint.url, cause });
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onExternalAbort);
    }
  };
}

function httpError(response: FetchResponse, endpoint: string): TransportError {
  const status = response.status;
  let kind: FailureKind;
  if (status === 429) kind = "rate-limit";
  else if (status === 408) kind = "timeout";
  else if (status >= 500) kind = "server-error";
  else kind = "rpc-error";

  const err = new TransportError(`HTTP ${status} from ${endpoint}`, {
    kind,
    endpoint,
    statusCode: status,
  });
  if (kind === "rate-limit") {
    err.retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
  }
  return err;
}

/** Throws when a 200 response carries a node-health JSON-RPC error code. */
function assertHealthyRpcResult(parsed: unknown, endpoint: string): void {
  if (!parsed || typeof parsed !== "object") return;
  const error = (parsed as { error?: { code?: number; message?: string } }).error;
  if (!error || typeof error.code !== "number") return;
  if (RETRYABLE_RPC_CODES.has(error.code)) {
    const kind: FailureKind = error.code === -32429 ? "rate-limit" : "server-error";
    throw new TransportError(error.message ?? `RPC error ${error.code}`, {
      kind,
      endpoint,
      statusCode: error.code,
    });
  }
}

function safeParse(raw: string, endpoint: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (cause) {
    throw new TransportError(`Malformed JSON response from ${endpoint}`, {
      kind: "server-error",
      endpoint,
      cause,
    });
  }
}

/** Parses a `Retry-After` header (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - now);
  return undefined;
}

function isTimeout(cause: unknown): boolean {
  return cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
