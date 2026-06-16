# solana-resilience-kit

> Systems-grade SDK that improves **RPC and transaction reliability** for Solana dApps. Built for **web3.js v2.0**.

[![CI](https://github.com/eternaki/solana-resilience-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/eternaki/solana-resilience-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Public RPC endpoints rate-limit you. Private ones go down. Transactions get
dropped during congestion or front-run in the mempool. `solana-resilience-kit`
is a thin, dependency-light layer that sits between your app and the network and
makes all of that someone else's problem — while keeping the exact web3.js v2.0
API you already use.

```ts
import { createResilientRpc } from "solana-resilience-kit";

const { rpc, transport } = createResilientRpc({
  endpoints: [
    "https://api.mainnet-beta.solana.com",
    { url: "https://your-private-node.example.com", headers: { authorization: "Bearer …" }, weight: 5 },
    "https://solana-rpc.publicnode.com",
  ],
  strategy: "least-latency",
});

// Standard web3.js v2.0 — now load-balanced, retried, and failed over.
const slot = await rpc.getSlot().send();

transport.getHealth();   // per-endpoint circuit state, latency, failures
```

## What you get

| Capability | Module |
| --- | --- |
| Health-aware **load balancing** across endpoints (round-robin / weighted / least-latency / random) | `createResilientTransport` |
| Per-endpoint **circuit breakers**, exponential **backoff + jitter**, automatic **failover** | `createResilientTransport` |
| **Rate-limit** detection (HTTP 429 + `Retry-After` + node-health RPC codes) and cooldown | transport |
| **Reliable transaction** sending: rebroadcast + confirmation tracking + blockhash-expiry detection | `ReliableSender` |
| **Jito / MEV** bundle & transaction routing with automatic RPC fallback | `JitoClient` |
| **Dynamic priority-fee** estimation (local percentile + pluggable providers like Helius) | `LocalFeeEstimator`, `HttpFeeProvider` |
| Plug-and-play **wallet** integration | `solana-resilience-kit/wallet` |
| **Observability**: OpenTelemetry + Datadog exporters (+ in-memory) | `solana-resilience-kit/observability` |
| **Diagnostics CLI**: RPC health, latency benchmark, transaction watch | `srk` |
| **Network simulation** harness for deterministic tests | `solana-resilience-kit/testing` |

## Install

```bash
pnpm add solana-resilience-kit @solana/web3.js
```

`@solana/web3.js@^2.0.0` is a peer dependency. `@opentelemetry/api` and a Datadog
StatsD client (e.g. `hot-shots`) are only needed if you use those exporters.

## Resilient transport

Spreads traffic across endpoints and retries/fails-over on transport errors.
Ordinary JSON-RPC program errors (a failed simulation, say) pass straight
through to your client untouched — only node-health problems trigger failover.

```ts
import { createResilientTransport } from "solana-resilience-kit";
import { createSolanaRpcFromTransport } from "@solana/web3.js";

const resilient = createResilientTransport({
  endpoints: [/* … */],
  strategy: "least-latency",       // round-robin | weighted | least-latency | random
  maxRetries: 3,                   // extra attempts after the first, each may pick a new endpoint
  backoff: { baseMs: 200, maxMs: 5_000, factor: 2, jitter: 0.5 },
  circuitBreaker: { failureThreshold: 5, resetTimeoutMs: 10_000 },
  requestTimeoutMs: 15_000,
});

const rpc = createSolanaRpcFromTransport(resilient.transport);
```

## Reliable transactions

Survives congestion: re-broadcasts on a cadence and polls for the target
commitment, stopping early when the blockhash expires.

```ts
import { createReliableSender, createWeb3SenderRpc, JitoClient } from "solana-resilience-kit";

const sender = createReliableSender({
  rpc: createWeb3SenderRpc(rpc),   // adapts a web3.js v2.0 Rpc
  jito: new JitoClient(),          // optional — enables the "jito" route
  commitment: "confirmed",
  rebroadcastIntervalMs: 2_000,
  timeoutMs: 60_000,
});

const result = await sender.sendAndConfirm(
  { base64Tx, signature, lastValidBlockHeight },
  { route: "jito" },              // tries Jito, falls back to RPC automatically
);
// → { outcome: "confirmed", route, attempts, elapsedMs, slot }
```

## Jito / MEV routing

```ts
import { JitoClient, pickTipAccount } from "solana-resilience-kit";

const jito = new JitoClient({ blockEngineUrl: "https://mainnet.block-engine.jito.wtf" });
const tipAccount = pickTipAccount(await jito.getTipAccounts()); // add a tip transfer to your tx
await jito.sendBundle([base64Tx1, base64Tx2]);                  // atomic bundle (≤ 5 txs)
```

## Dynamic fee estimation

```ts
import { FeeEstimatorChain, HttpFeeProvider, LocalFeeEstimator } from "solana-resilience-kit";

// Prefer an external provider, fall back to local cluster estimation.
const fees = new FeeEstimatorChain([
  new HttpFeeProvider({ url: "https://mainnet.helius-rpc.com/?api-key=…" }),
  new LocalFeeEstimator(feeRpc), // feeRpc.getRecentPrioritizationFees(...)
]);

const { microLamports } = await fees.estimate({ level: "high", accountKeys });
```

## Observability

```ts
import { createResilientRpc } from "solana-resilience-kit";
import { OpenTelemetryMetrics, DatadogMetrics, CompositeMetrics } from "solana-resilience-kit/observability";

const metrics = new CompositeMetrics(
  new OpenTelemetryMetrics(meter),     // @opentelemetry/api Meter
  new DatadogMetrics(statsdClient),    // e.g. hot-shots
);

const { rpc } = createResilientRpc({ endpoints, metrics });
```

Exports request counts/latency, retries, failovers, circuit transitions, and
transaction outcomes — tagged by endpoint, method, and failure kind.

## Wallet integration

```ts
import { wrapWallet, createWeb3Serializer } from "solana-resilience-kit/wallet";

const resilientWallet = wrapWallet({
  wallet,                              // any signer with signTransaction(tx)
  sender,                              // a ReliableSender
  serializer: createWeb3Serializer(),  // web3.js v2.0 serialization
  defaultRoute: "jito",
});

await resilientWallet.signAndSend(tx, { lastValidBlockHeight });
```

## Diagnostics CLI

```bash
npx srk health    --endpoints https://a,https://b
npx srk benchmark --endpoints https://a,https://b --samples 50
npx srk watch <signature> --endpoints https://a
# add --json for machine-readable output
```

## Testing without a cluster

A deterministic simulator (virtual clock + seeded RNG + scriptable transport)
lets you unit-test resilience behaviour — drops, latency, rate-limits, failover.

```ts
import { createResilientTransport } from "solana-resilience-kit";
import { FakeClock, createMockTransport, ok, fail } from "solana-resilience-kit/testing";

const clock = new FakeClock();
const rt = createResilientTransport({
  strategy: "round-robin",
  runtime: clock.asRuntime(),
  endpoints: [
    { url: "http://a", transport: createMockTransport([fail("server-error")], { clock }) },
    { url: "http://b", transport: createMockTransport([ok({ slot: 7 })], { clock }) },
  ],
});

// Resolves from endpoint B after A fails — no real network, no real timers.
const res = await rt.transport({ payload: { method: "getSlot" } });
```

## Feature checklist

- [x] web3.js v2.0 transport: load balancing, circuit breakers, backoff, failover
- [x] Wallet-adapter integration
- [x] Jito / MEV routing with automatic RPC fallback
- [x] External + local dynamic fee estimation
- [x] Observability exporters (OpenTelemetry, Datadog)
- [x] Diagnostics CLI
- [x] Network-drop / latency simulation tests, 90%+ coverage

## Development

```bash
pnpm install
pnpm run check        # typecheck + lint + tests with coverage
pnpm run build        # bundle (ESM + CJS + d.ts) via tsup
```

Coverage thresholds are enforced (90% lines/functions/statements, 85% branches).
See [`examples/quickstart.ts`](./examples/quickstart.ts) for end-to-end wiring.

## License

MIT © eternaki
