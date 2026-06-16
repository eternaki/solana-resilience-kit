import type { RuntimeDeps } from "../types/index.js";

/** Fully-resolved runtime dependencies (no optional fields). */
export interface ResolvedRuntime {
  readonly now: () => number;
  readonly random: () => number;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Default cancellable sleep backed by `setTimeout`. */
export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Fill in defaults for any unset runtime dependency. */
export function resolveRuntime(deps?: RuntimeDeps): ResolvedRuntime {
  return {
    now: deps?.now ?? Date.now,
    random: deps?.random ?? Math.random,
    sleep: deps?.sleep ?? defaultSleep,
  };
}
