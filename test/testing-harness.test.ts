import { describe, expect, it } from "vitest";
import { TransportError } from "../src/errors.js";
import { FakeClock, seededRandom } from "../src/testing/fake-clock.js";
import { createMockTransport, fail, ok } from "../src/testing/mock-transport.js";
import { rejection } from "./helpers.js";

describe("FakeClock", () => {
  it("advances on sleep and reports time via now()", async () => {
    const clock = new FakeClock(1000);
    expect(clock.now()).toBe(1000);
    await clock.sleep(500);
    expect(clock.now()).toBe(1500);
  });

  it("rejects sleep when the signal is already aborted", async () => {
    const clock = new FakeClock();
    const ctrl = new AbortController();
    ctrl.abort(new Error("stop"));
    await expect(clock.sleep(10, ctrl.signal)).rejects.toThrow("stop");
  });

  it("builds runtime deps with a default PRNG", () => {
    const clock = new FakeClock();
    const rt = clock.asRuntime();
    expect(rt.random?.()).toBe(0.5);
    expect(rt.now).toBe(clock.now);
  });
});

describe("seededRandom", () => {
  it("is deterministic for a given seed", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("createMockTransport", () => {
  it("returns scripted success envelopes and counts calls", async () => {
    const t = createMockTransport([ok({ slot: 1 }), ok({ slot: 2 })]);
    const r1 = await t<{ result: { slot: number } }>({ payload: { id: 5 } });
    expect(r1).toEqual({ jsonrpc: "2.0", id: 5, result: { slot: 1 } });
    await t({ payload: {} });
    expect(t.calls).toBe(2);
  });

  it("repeats the last behavior once the script is exhausted", async () => {
    const t = createMockTransport([ok({ slot: 1 })]);
    await t({ payload: {} });
    const r = await t<{ result: unknown }>({ payload: {} });
    expect(r.result).toEqual({ slot: 1 });
  });

  it("throws a TransportError on a fail behavior", async () => {
    const t = createMockTransport([fail("timeout")], { endpoint: "x" });
    const err = await rejection(t({ payload: {} }));
    expect(err).toBeInstanceOf(TransportError);
    expect(err.kind).toBe("timeout");
  });

  it("supports a generator function and advances the clock by latency", async () => {
    const clock = new FakeClock();
    const t = createMockTransport((call) => (call === 0 ? fail("network") : ok({}, 30)), { clock });
    await t({ payload: {} }).catch(() => {});
    await t({ payload: {} });
    expect(clock.now()).toBe(40); // 10 (default fail latency) + 30
  });

  it("honours an already-aborted signal", async () => {
    const t = createMockTransport([ok()]);
    const ctrl = new AbortController();
    ctrl.abort(new Error("cancel"));
    await expect(t({ payload: {}, signal: ctrl.signal })).rejects.toThrow("cancel");
  });
});
