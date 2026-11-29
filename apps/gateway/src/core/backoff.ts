export interface BackoffOptions { baseMs: number; maxMs: number }
/** Exponential backoff with full jitter: uniform in [0, min(max, base * 2^attempt)]. `rng` is injectable for tests. */
export function backoffDelay(attempt: number, o: BackoffOptions, rng: () => number = Math.random): number {
  const cap = Math.min(o.maxMs, o.baseMs * 2 ** Math.min(attempt, 30));
  return Math.floor(rng() * cap);
}
