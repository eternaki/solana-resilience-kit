/**
 * End-to-end quickstart: a load-balanced, observable RPC client plus a reliable
 * transaction sender with Jito routing and dynamic fee estimation.
 *
 * Run with: `pnpm exec tsx examples/quickstart.ts` (after `pnpm add tsx`).
 */
import {
  JitoClient,
  LocalFeeEstimator,
  type PrioritizationFeeRpc,
  createReliableSender,
  createResilientRpc,
  createWeb3SenderRpc,
} from "../src/index.js";
import { InMemoryMetrics } from "../src/observability/index.js";

async function main(): Promise<void> {
  const metrics = new InMemoryMetrics();

  // 1. A resilient, load-balanced web3.js v2.0 RPC client.
  const { rpc, transport } = createResilientRpc({
    endpoints: ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"],
    strategy: "least-latency",
    metrics,
  });

  // Use it exactly like a normal web3.js v2.0 RPC client.
  const slot = await rpc.getSlot().send();
  console.log("current slot:", slot);

  // 2. Inspect endpoint health at any time.
  console.table(transport.getHealth());

  // 3. Dynamic priority-fee estimation from the cluster's recent fees.
  const feeRpc: PrioritizationFeeRpc = {
    async getRecentPrioritizationFees(accounts) {
      const result = await rpc
        .getRecentPrioritizationFees(
          accounts as Parameters<typeof rpc.getRecentPrioritizationFees>[0],
        )
        .send();
      return result.map((r: { slot: bigint | number; prioritizationFee: bigint | number }) => ({
        slot: Number(r.slot),
        prioritizationFee: Number(r.prioritizationFee),
      }));
    },
  };
  const fee = await new LocalFeeEstimator(feeRpc).estimate({ level: "high" });
  console.log("suggested priority fee (µlamports/CU):", fee.microLamports);

  // 4. A reliable sender with Jito routing + RPC fallback.
  const sender = createReliableSender({
    rpc: createWeb3SenderRpc(rpc),
    jito: new JitoClient(),
    metrics,
    commitment: "confirmed",
  });

  // Given a signed, serialized transaction you would:
  //   await sender.sendAndConfirm(
  //     { base64Tx, signature, lastValidBlockHeight },
  //     { route: "jito" },
  //   );
  void sender;

  console.log("metrics snapshot:", metrics.snapshot());
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
