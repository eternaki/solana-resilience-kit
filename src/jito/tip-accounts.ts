/**
 * Well-known Jito tip accounts (mainnet). Used as a fallback when
 * `getTipAccounts` is unavailable. A tip transfer to one of these is required
 * for a bundle / Jito transaction to be considered by the block engine.
 *
 * @see https://docs.jito.wtf/lowlatencytxnsend/
 */
export const JITO_TIP_ACCOUNTS: readonly string[] = [
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
];

/** Default Jito block-engine base URLs by region/cluster. */
export const JITO_BLOCK_ENGINES = {
  mainnet: "https://mainnet.block-engine.jito.wtf",
  amsterdam: "https://amsterdam.mainnet.block-engine.jito.wtf",
  frankfurt: "https://frankfurt.mainnet.block-engine.jito.wtf",
  ny: "https://ny.mainnet.block-engine.jito.wtf",
  tokyo: "https://tokyo.mainnet.block-engine.jito.wtf",
} as const;

/** Deterministically pick a tip account using an injectable PRNG. */
export function pickTipAccount(
  accounts: readonly string[] = JITO_TIP_ACCOUNTS,
  random: () => number = Math.random,
): string {
  if (accounts.length === 0) throw new Error("No tip accounts available");
  const idx = Math.min(Math.floor(random() * accounts.length), accounts.length - 1);
  return accounts[idx] as string;
}
