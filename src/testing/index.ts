/**
 * Network simulation utilities for testing resilience behaviour without a live
 * cluster. Import from `solana-resilience-kit/testing`.
 */
export { FakeClock, seededRandom } from "./fake-clock.js";
export {
  type Behavior,
  createMockTransport,
  fail,
  ok,
  type MockTransportOptions,
} from "./mock-transport.js";
