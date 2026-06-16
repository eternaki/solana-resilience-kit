# solana-resilience-kit

> Systems-grade SDK that improves **RPC and transaction reliability** for Solana dApps. Built for **web3.js v2.0**.

[![CI](https://github.com/eternaki/solana-resilience-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/eternaki/solana-resilience-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Public RPC endpoints rate-limit you. Private ones go down. Transactions get
dropped during congestion or front-run in the mempool. `solana-resilience-kit`
is a thin, dependency-light layer that sits between your app and the network and
makes all of that someone else's problem.

It plugs directly into web3.js v2.0's transport abstraction, so you keep the
exact RPC API you already use:

```ts
import { createSolanaRpcFromTransport } from "@solana/web3.js";
import { createResilientTransport } from "solana-resilience-kit";

const resilient = createResilientTransport({
  endpoints: [
    "https://api.mainnet-beta.solana.com",
    { url: "https://your-private-node.example.com", headers: { authorization: "Bearer …" }, weight: 5 },
    "https://solana-rpc.publicnode.com",
  ],
  strategy: "least-latency",
});

const rpc = createSolanaRpcFromTransport(resilient.transport);

// Same web3.js v2.0 API — now load-balanced, retried, and failed over.
const slot = await rpc.getSlot().send();
```

---

## Why

| Failure mode | What the kit does |
| --- | --- |
| Endpoint returns 429 / rate-limits | Detects it (status + `Retry-After` + node-health RPC codes), cools the endpoint down, routes elsewhere |
| Endpoint is flaky / 5xx / times out | Per-endpoint **circuit breaker** trips, traffic moves to healthy nodes, the breaker probes recovery |
| One node is slow | `least-latency` routing sends requests to the fastest healthy node (EWMA latency) |
| Transient blip | Exponential backoff **with jitter** and automatic **failover** to the next endpoint |
| You need visibility | Structured metric events stream to OpenTelemetry / Datadog (see [Observability](#observability)) |

## Install

```bash
pnpm add solana-resilience-kit @solana/web3.js
```

`@solana/web3.js@^2.0.0` is a peer dependency.

## Core concepts

### Resilient transport

A `ResilientTransport` wraps N endpoints and exposes a single `transport`
function that is structurally identical to a web3.js v2.0 transport. Every
request is routed to a healthy endpoint and retried/failed-over on transport
errors.

```ts
const resilient = createResilientTransport({
  endpoints: [/* … */],
  strategy: "least-latency",          // "round-robin" | "weighted" | "least-latency" | "random"
  maxRetries: 3,                       // additional attempts after the first
  backoff: { baseMs: 200, maxMs: 5_000, factor: 2, jitter: 0.5 },
  circuitBreaker: { failureThreshold: 5, resetTimeoutMs: 10_000 },
  requestTimeoutMs: 15_000,
  metrics: mySink,                     // optional MetricsSink
});

resilient.getHealth();   // EndpointHealth[] — circuit state, latency, failures
resilient.healthyCount;  // eligible endpoints right now
```

### Failure classification

Transport errors are categorized (`timeout`, `rate-limit`, `server-error`,
`network`, `rpc-error`) so the retry logic only retries what makes sense.
Ordinary JSON-RPC program errors (e.g. a failed simulation) pass straight
through to your RPC client untouched — only node-health problems trigger
failover.

## Testing without a cluster

The kit ships a deterministic network simulator so you can unit-test resilience
behaviour (drops, latency, rate-limits) with a virtual clock and seeded RNG.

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

## Roadmap (in this repo)

- [x] Resilient web3.js v2.0 transport: load balancing, circuit breaker, backoff, failover
- [x] Network simulation harness (drops / latency / rate-limit) + virtual clock
- [ ] Reliable transaction sender (rebroadcast + confirmation tracking)
- [ ] Jito / MEV bundle routing with RPC fallback
- [ ] Dynamic priority-fee estimation (local + pluggable providers)
- [ ] Plug-and-play wallet-adapter integration
- [ ] Observability exporters (OpenTelemetry, Datadog)
- [ ] `srk` diagnostics CLI (RPC health, tx watch, endpoint benchmark)

## Development

```bash
pnpm install
pnpm run check        # typecheck + lint + tests with coverage
pnpm run build        # bundle (ESM + CJS + d.ts) via tsup
```

Coverage threshold is enforced at 90% lines/functions.

## License

MIT © eternaki
