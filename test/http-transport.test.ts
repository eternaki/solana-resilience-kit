import { describe, expect, it } from "vitest";
import { TransportError } from "../src/errors.js";
import {
  type FetchLike,
  type FetchResponse,
  createHttpTransport,
  parseRetryAfter,
} from "../src/transport/http-transport.js";
import { rejection } from "./helpers.js";

function response(
  body: unknown,
  init: { ok?: boolean; status?: number; headers?: Record<string, string> } = {},
): FetchResponse {
  const headers = init.headers ?? {};
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

const req = { payload: { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] } };

describe("createHttpTransport", () => {
  it("returns a parsed successful response", async () => {
    const fetchImpl: FetchLike = async () => response({ jsonrpc: "2.0", id: 1, result: 42 });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    await expect(t(req)).resolves.toEqual({ jsonrpc: "2.0", id: 1, result: 42 });
  });

  it("passes custom headers through", async () => {
    let seen: Record<string, string> = {};
    const fetchImpl: FetchLike = async (_url, init) => {
      seen = init.headers;
      return response({ result: 1 });
    };
    const t = createHttpTransport(
      { url: "http://a", headers: { authorization: "Bearer x" } },
      { fetchImpl },
    );
    await t(req);
    expect(seen.authorization).toBe("Bearer x");
    expect(seen["content-type"]).toBe("application/json");
  });

  it("maps 429 to a retryable rate-limit error with Retry-After", async () => {
    const fetchImpl: FetchLike = async () =>
      response("", { ok: false, status: 429, headers: { "retry-after": "3" } });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err).toBeInstanceOf(TransportError);
    expect(err.kind).toBe("rate-limit");
    expect(err.retryable).toBe(true);
    expect(err.retryAfterMs).toBe(3000);
  });

  it("maps 5xx to server-error", async () => {
    const fetchImpl: FetchLike = async () => response("", { ok: false, status: 503 });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err.kind).toBe("server-error");
    expect(err.retryable).toBe(true);
  });

  it("maps other 4xx to a non-retryable rpc-error", async () => {
    const fetchImpl: FetchLike = async () => response("", { ok: false, status: 401 });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err.kind).toBe("rpc-error");
    expect(err.retryable).toBe(false);
  });

  it("treats node-health RPC error codes as retryable", async () => {
    const fetchImpl: FetchLike = async () =>
      response({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "node is behind" } });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err.kind).toBe("server-error");
  });

  it("treats -32429 as a rate-limit", async () => {
    const fetchImpl: FetchLike = async () =>
      response({ jsonrpc: "2.0", id: 1, error: { code: -32429, message: "too many" } });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err.kind).toBe("rate-limit");
  });

  it("passes ordinary program errors straight through", async () => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32002, message: "tx simulation failed" },
    };
    const fetchImpl: FetchLike = async () => response(body);
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    await expect(t(req)).resolves.toEqual(body);
  });

  it("maps malformed JSON to server-error", async () => {
    const fetchImpl: FetchLike = async () => response("<<not json>>");
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err.kind).toBe("server-error");
  });

  it("maps a thrown network failure to network", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const err = await rejection(t(req));
    expect(err.kind).toBe("network");
  });

  it("aborts and reports a timeout", async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl, requestTimeoutMs: 5 });
    const err = await rejection(t(req));
    expect(err).toBeInstanceOf(TransportError);
    expect(err.kind).toBe("timeout");
  });

  it("enforces the timeout while the response body is still streaming", async () => {
    // Headers arrive instantly (ok), but the body never resolves until aborted.
    const fetchImpl: FetchLike = async (_url, init) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () =>
        new Promise<string>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl, requestTimeoutMs: 5 });
    const err = await rejection(t(req));
    expect(err).toBeInstanceOf(TransportError);
    expect(err.kind).toBe("timeout");
  });

  it("propagates a caller-initiated abort without wrapping it", async () => {
    const controller = new AbortController();
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const t = createHttpTransport({ url: "http://a" }, { fetchImpl });
    const reason = new Error("user cancelled");
    const p = t({ payload: req.payload, signal: controller.signal }).catch((e) => e);
    controller.abort(reason);
    expect(await p).toBe(reason);
  });
});

describe("parseRetryAfter", () => {
  it("parses seconds", () => {
    expect(parseRetryAfter("5")).toBe(5000);
  });
  it("parses an HTTP date relative to now", () => {
    const now = 1_000_000;
    const future = new Date(now + 2000).toUTCString();
    // toUTCString truncates ms, so allow a 1s tolerance
    const parsed = parseRetryAfter(future, now) ?? 0;
    expect(parsed).toBeGreaterThanOrEqual(1000);
    expect(parsed).toBeLessThanOrEqual(2000);
  });
  it("returns undefined for null or garbage", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});
