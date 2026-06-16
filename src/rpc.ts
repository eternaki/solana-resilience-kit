import { createSolanaRpcFromTransport } from "@solana/web3.js";
import {
  type ResilientTransport,
  type ResilientTransportConfig,
  createResilientTransport,
} from "./transport/resilient-transport.js";
import type { RpcTransport } from "./types/index.js";

/** A web3.js v2.0 RPC client backed by the kit's resilient transport. */
export interface ResilientRpc {
  /** Standard web3.js v2.0 RPC client — use it exactly as usual. */
  readonly rpc: ReturnType<typeof createSolanaRpcFromTransport>;
  /** The underlying transport, for health snapshots and metrics. */
  readonly transport: ResilientTransport;
}

/**
 * One-call setup: builds a {@link ResilientTransport} from the given endpoints
 * and wraps it in a web3.js v2.0 RPC client.
 *
 * ```ts
 * const { rpc, transport } = createResilientRpc({ endpoints: [a, b, c] });
 * const slot = await rpc.getSlot().send();
 * transport.getHealth();
 * ```
 */
export function createResilientRpc(config: ResilientTransportConfig): ResilientRpc {
  const transport = createResilientTransport(config);
  const rpc = createSolanaRpcFromTransport(
    transport.transport as Parameters<typeof createSolanaRpcFromTransport>[0],
  );
  return { rpc, transport };
}

export type { RpcTransport };
