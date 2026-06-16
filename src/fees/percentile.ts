/**
 * Linear-interpolation percentile over an unsorted sample set.
 *
 * @param values Raw samples (need not be sorted).
 * @param p Percentile in [0, 100].
 * @returns The percentile value, or 0 for an empty input.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0] as number;
  const clamped = Math.min(100, Math.max(0, p));
  const rank = (clamped / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  const lowValue = sorted[low] as number;
  if (low === high) return lowValue;
  const highValue = sorted[high] as number;
  const weight = rank - low;
  return lowValue + (highValue - lowValue) * weight;
}
