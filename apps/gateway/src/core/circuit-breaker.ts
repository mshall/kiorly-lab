export type BreakerState = "closed" | "open" | "half-open";
export interface BreakerOptions { failureThreshold: number; cooldownMs: number; now?: () => number }

/** Opens after N consecutive failures, lets one probe through after the cooldown, closes on success. */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private st: BreakerState = "closed";
  private readonly o: Required<BreakerOptions>;
  constructor(o: BreakerOptions) { this.o = { now: Date.now, ...o }; }

  get state(): BreakerState {
    if (this.st === "open" && this.o.now() - this.openedAt >= this.o.cooldownMs) this.st = "half-open";
    return this.st;
  }
  /** True when a request may be attempted now. */
  allow(): boolean { return this.state !== "open"; }
  retryInMs(): number { return this.state === "open" ? Math.max(0, this.o.cooldownMs - (this.o.now() - this.openedAt)) : 0; }
  success(): void { this.failures = 0; this.st = "closed"; }
  failure(): void {
    this.failures++;
    if (this.st === "half-open" || this.failures >= this.o.failureThreshold) { this.st = "open"; this.openedAt = this.o.now(); }
  }
  consecutiveFailures(): number { return this.failures; }
}
