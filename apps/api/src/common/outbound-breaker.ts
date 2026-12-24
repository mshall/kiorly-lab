/**
 * Circuit breaker for the product's calls to the marketplace API (service separation, stage 1).
 *
 * A marketplace outage must never slow or break a core flow of this product. Every non-essential outbound call goes through `guardedFetch`:
 * after `threshold` consecutive failures (network error, timeout, HTTP 5xx) the breaker opens and further calls fail at once with CircuitOpenError
 * (no waiting for a timeout) for `openMs`; then ONE trial call is let through (half-open) and its result closes or re-opens the breaker.
 * Callers keep their existing fallback (stay PENDING, retry later, "could not be reached"). Status holds names, states and counters only.
 * KIORLY_MP_BREAKER_THRESHOLD (default 5, 1..100) and KIORLY_MP_BREAKER_OPEN_MS (default 30000, 1000..600000).
 */

export class CircuitOpenError extends Error {
  readonly code = "CIRCUIT_OPEN";
  constructor(readonly breaker: string) { super(`circuit open: ${breaker}`); this.name = "CircuitOpenError"; }
}

export type BreakerState = "closed" | "open" | "half-open";

export class Breaker {
  private failures = 0;
  private openedAt = 0;
  private trial = false;
  rejected = 0;
  tripped = 0;
  constructor(readonly name: string, private readonly cfg: () => { threshold: number; openMs: number }, private readonly now: () => number = Date.now) {}

  state(): BreakerState {
    if (this.failures < this.cfg().threshold) return "closed";
    return this.now() - this.openedAt >= this.cfg().openMs ? "half-open" : "open";
  }
  /** true when a call may proceed (closed, or the single half-open trial). */
  tryAcquire(): boolean {
    const s = this.state();
    if (s === "closed") return true;
    if (s === "half-open" && !this.trial) { this.trial = true; return true; }
    this.rejected++;
    return false;
  }
  /** Whether a call would be let through, without taking the trial slot (for schedulers that decide whether to start work at all). */
  isOpen(): boolean { const s = this.state(); return s === "open" || (s === "half-open" && this.trial); }
  success(): void { this.failures = 0; this.trial = false; }
  failure(): void {
    const was = this.state();
    this.failures++;
    this.trial = false;
    if (this.failures >= this.cfg().threshold) { if (was !== "open") this.tripped++; this.openedAt = this.now(); }
  }
  status() { return { name: this.name, state: this.state(), consecutiveFailures: this.failures, rejected: this.rejected, tripped: this.tripped }; }
}

const cfg = () => {
  const n = (v: string | undefined, d: number, lo: number, hi: number) => { const x = Number(v); return v && Number.isFinite(x) && x >= lo && x <= hi ? Math.floor(x) : d; };
  return { threshold: n(process.env.KIORLY_MP_BREAKER_THRESHOLD, 5, 1, 100), openMs: n(process.env.KIORLY_MP_BREAKER_OPEN_MS, 30_000, 1_000, 600_000) };
};
const registry = new Map<string, Breaker>();
export function breaker(name: string): Breaker {
  let b = registry.get(name);
  if (!b) { b = new Breaker(name, cfg); registry.set(name, b); }
  return b;
}
export const breakerStatus = () => [...registry.values()].map((b) => b.status());
/** Test hook. */
export function resetBreakers(): void { registry.clear(); }

/**
 * Breaker name for a call site whose target host varies per tenant or per partner (outbox deliveries): one failing host never opens the breaker of another.
 * Only the host is part of the name (no path, query or credentials), so statuses stay PHI- and secret-free.
 */
export function breakerNameFor(name: string, url: string | URL): string {
  try { return `${name}@${new URL(url).host}`; } catch { return name; }
}

/** fetch behind a named breaker. Network errors, timeouts and 5xx count as failures; other statuses (including 4xx) prove the host is up. Throws CircuitOpenError while open. */
export async function guardedFetch(name: string, input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1], impl: typeof fetch = (...a) => fetch(...a)): Promise<Response> {
  const b = breaker(name);
  if (!b.tryAcquire()) throw new CircuitOpenError(name);
  try {
    const res = await impl(input, init);
    if (res.status >= 500) b.failure(); else b.success();
    return res;
  } catch (e) {
    b.failure();
    throw e;
  }
}
