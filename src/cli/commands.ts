import pc from "picocolors";
import { EndpointState } from "../health/endpoint-state.js";
import type { Commitment, SenderRpc, SignatureStatus } from "../transactions/types.js";
import type { FetchLike } from "../transport/http-transport.js";
import {
  type ResilientTransport,
  createResilientTransport,
} from "../transport/resilient-transport.js";
import type { EndpointHealth, RpcTransport, RuntimeDeps } from "../types/index.js";
import { defaultSleep } from "../util/runtime.js";

/** Default endpoint used when the caller does not supply one. */
export const DEFAULT_ENDPOINTS: readonly string[] = ["https://api.mainnet-beta.solana.com"];

/**
 * Output sink for CLI commands. Injectable so tests can capture lines without
 * touching the real console.
 */
export interface CliIo {
  /** Emit a single line of output. */
  log(line: string): void;
}

/** Default {@link CliIo} that writes to stdout via `console.log`. */
export const consoleIo: CliIo = {
  log(line: string): void {
    process.stdout.write(`${line}\n`);
  },
};

/** Options accepted by {@link healthCommand}. */
export interface HealthOptions {
  /** RPC endpoints to probe (bare URLs). */
  endpoints: string[];
  /** Pre-built transport; when omitted one is built over `endpoints`. */
  transport?: RpcTransport;
  /** Print machine-readable JSON instead of a table. */
  json?: boolean;
  /** Output sink (defaults to {@link consoleIo}). */
  io?: CliIo;
  /** Custom `fetch` forwarded to the built-in HTTP transport. */
  fetchImpl?: FetchLike;
  /** Injectable runtime (clock) for deterministic latency in tests. */
  runtime?: RuntimeDeps;
}

/** Builds a JSON-RPC request payload for the resilient transport. */
function rpcPayload(method: string, params: unknown[] = []): { payload: unknown } {
  return { payload: { jsonrpc: "2.0", id: 1, method, params } };
}

/**
 * Resolves a usable transport plus a `getHealth` accessor. When the caller
 * passes a bare {@link RpcTransport} (e.g. a mock in tests) we wrap each
 * endpoint in its own {@link ResilientTransport} so health snapshots are
 * populated; when no transport is given we build one over `endpoints`.
 */
function resolveTransport(
  endpoints: string[],
  fetchImpl: FetchLike | undefined,
  transport: RpcTransport | undefined,
  runtime: RuntimeDeps | undefined,
): { send: RpcTransport; getHealth: () => EndpointHealth[] } {
  if (transport) {
    const now = runtime?.now ?? Date.now;
    const breaker = { failureThreshold: 1 };
    const states = endpoints.map((url) => new EndpointState({ url }, transport, breaker, now));
    const send: RpcTransport = async <TResponse>(request: {
      payload: unknown;
      signal?: AbortSignal;
    }) => {
      // Drive every endpoint state so health reflects the supplied transport.
      let last: TResponse | undefined;
      let lastError: unknown;
      let any = false;
      for (const state of states) {
        const startedAt = now();
        try {
          last = await state.transport<TResponse>(request);
          state.recordSuccess(now() - startedAt);
          any = true;
        } catch (error) {
          state.recordFailure("unknown", now() - startedAt);
          lastError = error;
        }
      }
      if (!any) throw lastError ?? new Error("All endpoints failed");
      return last as TResponse;
    };
    return { send, getHealth: () => states.map((s) => s.snapshot()) };
  }

  const rt: ResilientTransport = createResilientTransport({ endpoints, fetchImpl, runtime });
  return { send: rt.transport, getHealth: () => rt.getHealth() };
}

/** Colorizes a boolean health flag. */
function healthLabel(healthy: boolean): string {
  return healthy ? pc.green("yes") : pc.red("no");
}

/**
 * Probes every endpoint through the resilient transport (`getHealth` then
 * `getSlot`) to populate health statistics, then prints a table — or JSON when
 * `json` is set — and returns the resulting health snapshot.
 */
export async function healthCommand(opts: HealthOptions): Promise<EndpointHealth[]> {
  const io = opts.io ?? consoleIo;
  const { send, getHealth } = resolveTransport(
    opts.endpoints,
    opts.fetchImpl,
    opts.transport,
    opts.runtime,
  );

  for (const method of ["getHealth", "getSlot"]) {
    await send(rpcPayload(method)).catch(() => undefined);
  }

  const health = getHealth();

  if (opts.json) {
    io.log(JSON.stringify(health, null, 2));
    return health;
  }

  io.log(
    pc.bold("endpoint                              circuit    healthy  avgLatencyMs  failures"),
  );
  for (const h of health) {
    const name = h.name.padEnd(36).slice(0, 36);
    const circuit = h.circuit.padEnd(9);
    const healthy = healthLabel(h.healthy).padEnd(h.healthy ? 12 : 11);
    const latency = String(h.avgLatencyMs).padStart(12);
    const failures = String(h.totalFailures).padStart(10);
    const line = `${name}  ${circuit}  ${healthy}  ${latency}  ${failures}`;
    io.log(h.healthy ? line : pc.red(line));
  }

  return health;
}

/** Options accepted by {@link benchmarkCommand}. */
export interface BenchmarkOptions {
  /** RPC endpoints to benchmark. */
  endpoints: string[];
  /** Number of `getSlot` samples to issue. Default 20. */
  samples?: number;
  /** Pre-built transport; when omitted one is built over `endpoints`. */
  transport?: RpcTransport;
  /** Output sink (defaults to {@link consoleIo}). */
  io?: CliIo;
  /** Custom `fetch` forwarded to the built-in HTTP transport. */
  fetchImpl?: FetchLike;
  /** Injectable runtime (clock) for deterministic latency in tests. */
  runtime?: RuntimeDeps;
}

/** One row of {@link benchmarkCommand}'s ranking. */
export interface BenchmarkResult {
  /** Endpoint label. */
  name: string;
  /** Average latency in ms. */
  avgLatencyMs: number;
  /** Total observed failures. */
  failures: number;
}

/**
 * Issues `samples` (default 20) `getSlot` requests through the transport, then
 * prints and returns a per-endpoint latency/failure ranking sorted
 * fastest-first.
 */
export async function benchmarkCommand(opts: BenchmarkOptions): Promise<BenchmarkResult[]> {
  const io = opts.io ?? consoleIo;
  const samples = opts.samples ?? 20;
  const { send, getHealth } = resolveTransport(
    opts.endpoints,
    opts.fetchImpl,
    opts.transport,
    opts.runtime,
  );

  for (let i = 0; i < samples; i++) {
    await send(rpcPayload("getSlot")).catch(() => undefined);
  }

  const ranking: BenchmarkResult[] = getHealth()
    .map((h) => ({ name: h.name, avgLatencyMs: h.avgLatencyMs, failures: h.totalFailures }))
    .sort((a, b) => a.avgLatencyMs - b.avgLatencyMs);

  io.log(pc.bold(`benchmark — ${samples} samples`));
  ranking.forEach((row, index) => {
    io.log(`${index + 1}. ${row.name}  ${row.avgLatencyMs}ms  failures=${row.failures}`);
  });

  return ranking;
}

/** Options accepted by {@link watchCommand}. */
export interface WatchOptions {
  /** Transaction signature to poll. */
  signature: string;
  /** RPC surface used to look up signature status. */
  rpc: SenderRpc;
  /** Commitment level that counts as settled. Default `confirmed`. */
  commitment?: Commitment;
  /** Delay between polls in ms. Default 1000. */
  pollIntervalMs?: number;
  /** Maximum number of polls before giving up. Default 30. */
  maxPolls?: number;
  /** Injectable runtime (sleep/clock) for deterministic tests. */
  runtime?: RuntimeDeps;
  /** Output sink (defaults to {@link consoleIo}). */
  io?: CliIo;
}

const COMMITMENT_RANK: Record<Commitment, number> = { processed: 1, confirmed: 2, finalized: 3 };

/** Whether a status is terminal: it failed, or reached the desired commitment. */
function isTerminal(status: SignatureStatus, desired: Commitment): boolean {
  if (status.err != null) return true;
  if (!status.confirmationStatus) return false;
  return COMMITMENT_RANK[status.confirmationStatus] >= COMMITMENT_RANK[desired];
}

/**
 * Polls `rpc.getSignatureStatus` until the transaction reaches a `confirmed` or
 * `finalized` status, fails (`err != null`), or `maxPolls` (default 30) is
 * exhausted. Sleeps between polls via the injected runtime. Prints each status
 * line and returns the final status (or `null` if none was ever seen).
 */
export async function watchCommand(opts: WatchOptions): Promise<SignatureStatus | null> {
  const io = opts.io ?? consoleIo;
  const sleep = opts.runtime?.sleep ?? defaultSleep;
  const pollIntervalMs = opts.pollIntervalMs ?? 1000;
  const maxPolls = opts.maxPolls ?? 30;
  const commitment = opts.commitment ?? "confirmed";

  let last: SignatureStatus | null = null;
  for (let poll = 1; poll <= maxPolls; poll++) {
    const status = await opts.rpc.getSignatureStatus(opts.signature);
    if (status) {
      last = status;
      const state = status.err != null ? "failed" : (status.confirmationStatus ?? "pending");
      const label =
        status.err != null
          ? pc.red(`poll ${poll}: failed (${JSON.stringify(status.err)})`)
          : `poll ${poll}: ${state}${status.slot != null ? ` @ slot ${status.slot}` : ""}`;
      io.log(label);
      if (isTerminal(status, commitment)) return status;
    } else {
      io.log(`poll ${poll}: not found`);
    }
    if (poll < maxPolls) await sleep(pollIntervalMs);
  }

  return last;
}
