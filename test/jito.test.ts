import { describe, expect, it } from "vitest";
import { JitoClient } from "../src/jito/jito-client.js";
import { JITO_TIP_ACCOUNTS, pickTipAccount } from "../src/jito/tip-accounts.js";
import type { FetchLike } from "../src/transport/http-transport.js";
import { rejection } from "./helpers.js";

interface Captured {
  url: string;
  body: unknown;
}

function captureFetch(result: unknown, captured: Captured[]): FetchLike {
  return async (url, init) => {
    captured.push({ url, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }),
    };
  };
}

describe("pickTipAccount", () => {
  it("picks from the default list deterministically", () => {
    expect(pickTipAccount(JITO_TIP_ACCOUNTS, () => 0)).toBe(JITO_TIP_ACCOUNTS[0]);
    expect(pickTipAccount(JITO_TIP_ACCOUNTS, () => 0.999)).toBe(
      JITO_TIP_ACCOUNTS[JITO_TIP_ACCOUNTS.length - 1],
    );
  });
  it("throws on an empty list", () => {
    expect(() => pickTipAccount([], () => 0)).toThrow();
  });
});

describe("JitoClient", () => {
  it("sends a single transaction to the transactions endpoint", async () => {
    const captured: Captured[] = [];
    const client = new JitoClient({ fetchImpl: captureFetch("sig123", captured) });
    const sig = await client.sendTransaction("BASE64TX");
    expect(sig).toBe("sig123");
    expect(captured[0]?.url).toContain("/api/v1/transactions");
    expect(captured[0]?.body).toMatchObject({ method: "sendTransaction" });
  });

  it("sends a bundle to the bundles endpoint", async () => {
    const captured: Captured[] = [];
    const client = new JitoClient({ fetchImpl: captureFetch("bundle123", captured) });
    const id = await client.sendBundle(["TX1", "TX2"]);
    expect(id).toBe("bundle123");
    expect(captured[0]?.url).toContain("/api/v1/bundles");
    expect(captured[0]?.body).toMatchObject({ method: "sendBundle" });
  });

  it("rejects empty and oversized bundles", async () => {
    const client = new JitoClient({ fetchImpl: captureFetch(null, []) });
    await expect(client.sendBundle([])).rejects.toThrow("empty");
    await expect(client.sendBundle(["1", "2", "3", "4", "5", "6"])).rejects.toThrow("limited to 5");
  });

  it("sets the auth header when a uuid is given", async () => {
    let headers: Record<string, string> = {};
    const fetchImpl: FetchLike = async (_url, init) => {
      headers = init.headers;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ result: "ok" }),
      };
    };
    const client = new JitoClient({ fetchImpl, uuid: "secret-uuid" });
    await client.sendTransaction("TX");
    expect(headers["x-jito-auth"]).toBe("secret-uuid");
  });

  it("falls back to bundled tip accounts on error", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      text: async () => "",
    });
    const client = new JitoClient({ fetchImpl });
    const accounts = await client.getTipAccounts();
    expect(accounts).toEqual(JITO_TIP_ACCOUNTS);
  });

  it("returns live tip accounts when available", async () => {
    const client = new JitoClient({ fetchImpl: captureFetch(["live-tip-account"], []) });
    const accounts = await client.getTipAccounts();
    expect(accounts).toEqual(["live-tip-account"]);
  });

  it("parses bundle statuses", async () => {
    const client = new JitoClient({
      fetchImpl: captureFetch({ value: [{ bundle_id: "b1", status: "Landed" }] }, []),
    });
    const statuses = await client.getBundleStatuses(["b1"]);
    expect(statuses[0]).toMatchObject({ bundle_id: "b1", status: "Landed" });
  });

  it("surfaces a Jito RPC error", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ error: { message: "bundle rejected", code: -32000 } }),
    });
    const client = new JitoClient({ fetchImpl });
    const err = await rejection(client.sendTransaction("TX"));
    expect(err.message).toBe("bundle rejected");
  });

  it("throws when the response omits the result field", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1 }),
    });
    const client = new JitoClient({ fetchImpl });
    const err = await rejection(client.sendTransaction("TX"));
    expect(err.message).toContain("no result");
  });

  it("maps a non-ok HTTP status to an error", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: async () => "",
    });
    const client = new JitoClient({ fetchImpl });
    const err = await rejection(client.sendTransaction("TX"));
    expect(err.message).toContain("HTTP 429");
  });
});
