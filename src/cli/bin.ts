#!/usr/bin/env node
import { createSolanaRpcFromTransport } from "@solana/web3.js";
import { cac } from "cac";
import { type Web3RpcLike, createWeb3SenderRpc } from "../transactions/web3-adapter.js";
import { createResilientTransport } from "../transport/resilient-transport.js";
import { DEFAULT_ENDPOINTS, benchmarkCommand, healthCommand, watchCommand } from "./commands.js";

/** Hardcoded CLI version (avoids importing package.json into the bundle). */
const VERSION = "0.1.0";

/** Parses a comma-separated `--endpoints` value into a trimmed URL list. */
function parseEndpoints(value: unknown): string[] {
  if (typeof value !== "string" || value.trim() === "") return [...DEFAULT_ENDPOINTS];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

const cli = cac("srk");

cli.option("--endpoints <list>", "Comma-separated RPC endpoints", {
  default: DEFAULT_ENDPOINTS.join(","),
});
cli.option("--json", "Emit machine-readable JSON where supported");

cli
  .command("health", "Probe endpoint health and print a status table")
  .action(async (options: { endpoints?: string; json?: boolean }) => {
    await healthCommand({
      endpoints: parseEndpoints(options.endpoints),
      json: Boolean(options.json),
    });
  });

cli
  .command("benchmark", "Benchmark endpoint latency over repeated requests")
  .option("--samples <n>", "Number of getSlot samples", { default: 20 })
  .action(async (options: { endpoints?: string; samples?: number }) => {
    await benchmarkCommand({
      endpoints: parseEndpoints(options.endpoints),
      samples: Number(options.samples) || 20,
    });
  });

cli
  .command("watch <signature>", "Poll a transaction signature until it settles")
  .action(async (signature: string, options: { endpoints?: string }) => {
    const endpoints = parseEndpoints(options.endpoints);
    const transport = createResilientTransport({ endpoints });
    const web3Rpc = createSolanaRpcFromTransport(
      transport.transport as unknown as Parameters<typeof createSolanaRpcFromTransport>[0],
    ) as unknown as Web3RpcLike;
    const rpc = createWeb3SenderRpc(web3Rpc);
    await watchCommand({ signature, rpc });
  });

cli.help();
cli.version(VERSION);
cli.parse();
