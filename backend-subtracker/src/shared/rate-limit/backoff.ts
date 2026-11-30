export interface BackoffOptions {
  firstMs: number;
  // Never longer than this.
  maxMs: number;
}

// A delay that doubles with every step: `firstMs` at step 0, then twice as long each step, at most
// `maxMs`. Steps below 0 count as 0.
export function doublingBackoff(
  step: number,
  { firstMs, maxMs }: BackoffOptions,
): number {
  const doublings = Math.max(0, Math.floor(step));
  // 2 ** 1024 is Infinity, which Math.min turns into maxMs.
  return Math.min(firstMs * 2 ** doublings, maxMs);
}
