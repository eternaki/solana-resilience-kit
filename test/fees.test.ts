import { describe, expect, it } from "vitest";
import { FeeEstimatorChain, LocalFeeEstimator } from "../src/fees/fee-estimator.js";
import { HttpFeeProvider } from "../src/fees/http-fee-provider.js";
import { percentile } from "../src/fees/percentile.js";
import type {
  FeeProvider,
  PrioritizationFeeRpc,
  PrioritizationFeeSample,
} from "../src/fees/types.js";
import type { FetchLike } from "../src/transport/http-transport.js";
import { rejection } from "./helpers.js";

function fakeRpc(fees: number[]): PrioritizationFeeRpc {
  const samples: PrioritizationFeeSample[] = fees.map((prioritizationFee, slot) => ({
    slot,
    prioritizationFee,
  }));
  return { getRecentPrioritizationFees: async () => samples };
}

describe("percentile", () => {
  it("returns 0 for empty input", () => {
    expect(percentile([], 50)).toBe(0);
  });
  it("returns the single value", () => {
    expect(percentile([7], 99)).toBe(7);
  });
  it("computes the median", () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
  });
  it("interpolates linearly", () => {
    expect(percentile([0, 10], 25)).toBe(2.5);
  });
  it("clamps out-of-range percentiles", () => {
    expect(percentile([1, 2, 3], 200)).toBe(3);
    expect(percentile([1, 2, 3], -5)).toBe(1);
  });
});

describe("LocalFeeEstimator", () => {
  it("estimates the configured percentile for a level", async () => {
    const est = new LocalFeeEstimator(fakeRpc([100, 200, 300, 400, 500]));
    const high = await est.estimate({ level: "high" }); // p75
    expect(high.microLamports).toBe(400);
    expect(high.source).toBe("local");
    const median = await est.estimate({ level: "medium" }); // p50
    expect(median.microLamports).toBe(300);
  });

  it("applies the floor when the cluster is idle", async () => {
    const est = new LocalFeeEstimator(fakeRpc([0, 0, 0]), { minMicroLamports: 10 });
    const fee = await est.estimate({ level: "medium" });
    expect(fee.microLamports).toBe(10);
  });

  it("applies the ceiling", async () => {
    const est = new LocalFeeEstimator(fakeRpc([9_999_999]), { maxMicroLamports: 1000 });
    const fee = await est.estimate({ level: "max" });
    expect(fee.microLamports).toBe(1000);
  });

  it("ignores zero samples unless all are zero", async () => {
    const est = new LocalFeeEstimator(fakeRpc([0, 0, 100, 200]), { minMicroLamports: 1 });
    const fee = await est.estimate({ level: "min" }); // p0 of nonzero -> 100
    expect(fee.microLamports).toBe(100);
  });
});

describe("FeeEstimatorChain", () => {
  it("requires at least one provider", () => {
    expect(() => new FeeEstimatorChain([])).toThrow();
  });

  it("returns the first successful provider's estimate", async () => {
    const failing: FeeProvider = {
      name: "bad",
      estimate: async () => {
        throw new Error("down");
      },
    };
    const local = new LocalFeeEstimator(fakeRpc([50]));
    const chain = new FeeEstimatorChain([failing, local]);
    const fee = await chain.estimate({ level: "medium" });
    expect(fee.source).toBe("local");
  });

  it("throws the last error when every provider fails", async () => {
    const fail = (name: string): FeeProvider => ({
      name,
      estimate: async () => {
        throw new Error(`${name} failed`);
      },
    });
    const chain = new FeeEstimatorChain([fail("a"), fail("b")]);
    const err = await rejection(chain.estimate());
    expect(err.message).toBe("b failed");
  });
});

describe("HttpFeeProvider", () => {
  const okFetch =
    (fee: number): FetchLike =>
    async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ result: { priorityFeeEstimate: fee } }),
    });

  it("parses a Helius-style estimate and maps the level", async () => {
    let sentBody = "";
    const fetchImpl: FetchLike = async (_url, init) => {
      sentBody = init.body;
      return (await okFetch(12345)(_url, init)) as never;
    };
    const provider = new HttpFeeProvider({ url: "https://helius", fetchImpl });
    const fee = await provider.estimate({ level: "veryHigh", accountKeys: ["acc1"] });
    expect(fee.microLamports).toBe(12345);
    expect(fee.source).toBe("helius");
    expect(sentBody).toContain("VeryHigh");
    expect(sentBody).toContain("acc1");
  });

  it("throws on a non-ok HTTP status", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      text: async () => "",
    });
    const provider = new HttpFeeProvider({ url: "https://helius", fetchImpl });
    const err = await rejection(provider.estimate());
    expect(err.message).toContain("HTTP 500");
  });

  it("throws when the response carries no estimate", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ result: {} }),
    });
    const provider = new HttpFeeProvider({ url: "https://helius", fetchImpl });
    const err = await rejection(provider.estimate());
    expect(err.message).toContain("no estimate");
  });

  it("surfaces an RPC error message", async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ error: { message: "bad params" } }),
    });
    const provider = new HttpFeeProvider({ url: "https://helius", fetchImpl });
    const err = await rejection(provider.estimate());
    expect(err.message).toBe("bad params");
  });
});
