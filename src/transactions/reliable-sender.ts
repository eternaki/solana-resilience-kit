import { TransactionConfirmationError } from "../errors.js";
import type { JitoClient } from "../jito/jito-client.js";
import type { MetricsSink, RuntimeDeps } from "../types/index.js";
import { type ResolvedRuntime, resolveRuntime } from "../util/runtime.js";
import type {
  Commitment,
  SendOptions,
  SendResult,
  SenderRpc,
  SignatureStatus,
  SignedTransaction,
} from "./types.js";

const COMMITMENT_ORDER: Record<Commitment, number> = {
  processed: 1,
  confirmed: 2,
  finalized: 3,
};

export interface ReliableSenderOptions {
  /** RPC used to broadcast and poll for confirmation. */
  readonly rpc: SenderRpc;
  /** Optional Jito client enabling the `jito` route. */
  readonly jito?: JitoClient;
  /** How often to re-broadcast the transaction, ms. Default 2000. */
  readonly rebroadcastIntervalMs?: number;
  /** How often to poll signature status, ms. Default 1000. */
  readonly pollIntervalMs?: number;
  /** Overall deadline, ms. Default 60000. */
  readonly timeoutMs?: number;
  /** Commitment level to wait for. Default `confirmed`. */
  readonly commitment?: Commitment;
  /** Skip preflight simulation on broadcast. Default true. */
  readonly skipPreflight?: boolean;
  readonly metrics?: MetricsSink;
  readonly runtime?: RuntimeDeps;
}

/**
 * Broadcasts a signed transaction and keeps it alive until it confirms, the
 * blockhash expires, or a deadline passes.
 *
 * Strategy (the standard congestion-survival pattern):
 *  1. Submit once via the chosen route (RPC, or Jito with RPC fallback).
 *  2. Re-broadcast via RPC every `rebroadcastIntervalMs` so the transaction
 *     keeps getting gossiped while leaders rotate.
 *  3. Poll `getSignatureStatus` every `pollIntervalMs` for the target
 *     commitment, while watching block height for blockhash expiry.
 */
export class ReliableSender {
  private readonly rpc: SenderRpc;
  private readonly jito?: JitoClient;
  private readonly rebroadcastIntervalMs: number;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly commitment: Commitment;
  private readonly skipPreflight: boolean;
  private readonly metrics?: MetricsSink;
  private readonly runtime: ResolvedRuntime;

  constructor(options: ReliableSenderOptions) {
    this.rpc = options.rpc;
    this.jito = options.jito;
    this.rebroadcastIntervalMs = options.rebroadcastIntervalMs ?? 2_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.commitment = options.commitment ?? "confirmed";
    this.skipPreflight = options.skipPreflight ?? true;
    this.metrics = options.metrics;
    this.runtime = resolveRuntime(options.runtime);
  }

  async sendAndConfirm(tx: SignedTransaction, options: SendOptions = {}): Promise<SendResult> {
    const startedAt = this.runtime.now();
    let route = options.route ?? "rpc";
    let attempts = 0;
    let lastBroadcast = Number.NEGATIVE_INFINITY;

    const finish = (outcome: "confirmed" | "failed" | "expired" | "timeout") => {
      this.metrics?.record({
        type: "transaction",
        outcome,
        route,
        attempts,
        elapsedMs: this.runtime.now() - startedAt,
        signature: tx.signature,
      });
    };

    while (true) {
      const elapsed = this.runtime.now() - startedAt;
      if (elapsed >= this.timeoutMs) {
        finish("timeout");
        throw new TransactionConfirmationError("Transaction confirmation timed out", {
          outcome: "timeout",
          attempts,
          signature: tx.signature,
        });
      }

      // (Re)broadcast on the configured cadence. A transient broadcast failure
      // must not abandon the watch — the transaction may already be in flight.
      if (this.runtime.now() - lastBroadcast >= this.rebroadcastIntervalMs) {
        const isFirst = attempts === 0;
        try {
          const used = await this.broadcast(tx, route, isFirst, options.signal);
          // Only the first submission defines the route; RPC re-broadcasts
          // afterwards must not overwrite a Jito origin.
          if (isFirst) route = used;
        } catch (err) {
          if (options.signal?.aborted) throw err;
        }
        attempts += 1;
        lastBroadcast = this.runtime.now();
      }

      const status = await this.poll(
        () => this.rpc.getSignatureStatus(tx.signature, options.signal),
        options.signal,
      );
      if (status) {
        if (status.err != null) {
          finish("failed");
          throw new TransactionConfirmationError("Transaction failed on-chain", {
            outcome: "failed",
            attempts,
            signature: tx.signature,
          });
        }
        if (meetsCommitment(status, this.commitment)) {
          finish("confirmed");
          return {
            signature: tx.signature,
            outcome: "confirmed",
            route,
            attempts,
            elapsedMs: this.runtime.now() - startedAt,
            slot: status.slot,
          };
        }
      }

      // Blockhash expiry: once the chain passes lastValidBlockHeight the tx can
      // never land, so stop early instead of waiting for the full timeout.
      const blockHeight = await this.poll(
        () => this.rpc.getBlockHeight(options.signal),
        options.signal,
      );
      if (blockHeight != null && blockHeight > tx.lastValidBlockHeight) {
        finish("expired");
        throw new TransactionConfirmationError(
          `Blockhash expired (block height ${blockHeight} > ${tx.lastValidBlockHeight})`,
          { outcome: "expired", attempts, signature: tx.signature },
        );
      }

      await this.runtime.sleep(this.pollIntervalMs, options.signal);
    }
  }

  /**
   * Run a confirmation-loop RPC call, swallowing transient failures (returning
   * `null`) so a single flaky poll does not abandon the watch. A caller-driven
   * abort is re-thrown.
   */
  private async poll<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted) throw err;
      return null;
    }
  }

  /**
   * Broadcast once. The first attempt honours the requested route (with Jito →
   * RPC fallback); subsequent re-broadcasts always go via RPC.
   */
  private async broadcast(
    tx: SignedTransaction,
    route: "rpc" | "jito",
    isFirst: boolean,
    signal?: AbortSignal,
  ): Promise<"rpc" | "jito"> {
    if (isFirst && route === "jito" && this.jito) {
      try {
        await this.jito.sendTransaction(tx.base64Tx, signal);
        return "jito";
      } catch {
        // Fall through to RPC; record the failover.
        this.metrics?.record({
          type: "failover",
          from: "jito",
          to: "rpc",
          method: "sendTransaction",
        });
      }
    }
    await this.rpc.sendRawTransaction(tx.base64Tx, { skipPreflight: this.skipPreflight }, signal);
    return "rpc";
  }
}

/** Convenience factory. */
export function createReliableSender(options: ReliableSenderOptions): ReliableSender {
  return new ReliableSender(options);
}

function meetsCommitment(status: SignatureStatus, desired: Commitment): boolean {
  if (!status.confirmationStatus) return false;
  return COMMITMENT_ORDER[status.confirmationStatus] >= COMMITMENT_ORDER[desired];
}
