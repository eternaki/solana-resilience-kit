/**
 * Public surface of the diagnostics CLI module. Re-exports the individually
 * testable command functions and their option types.
 *
 * @packageDocumentation
 */
export {
  type BenchmarkOptions,
  type BenchmarkResult,
  benchmarkCommand,
  type CliIo,
  consoleIo,
  DEFAULT_ENDPOINTS,
  type HealthOptions,
  healthCommand,
  type WatchOptions,
  watchCommand,
} from "./commands.js";
