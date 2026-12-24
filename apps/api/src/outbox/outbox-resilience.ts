/**
 * F-03 follow-up (V20.2 section 12): long-outage resilience for the Lab outbox. Pure helpers plus a small in-process breaker; no I/O.
 * Same behaviour as the Clinic outbox (kiorly-clinic PR 524), adapted to this table.
 *
 * Before: a row was a dead letter after MAX_ATTEMPTS (10) failures, i.e. about 51 minutes of receiver outage (backoff 2^n x 5 s capped at 15 min).
 * Now: a failing row stays PENDING until it is older than a wall-clock horizon (default 72 h, from `occurredAt`, or from `lastReplayedAt` when an operator
 * replayed it). After MAX_ATTEMPTS fast attempts the row is "parked": still PENDING, slower jittered cadence. Only the horizon makes it a dead letter.
 * Ordering is unchanged and still enforced in the database (a row waits for an earlier undelivered row of its order and target).
 *
 * Environment (all optional, bounded):
 *   OUTBOX_DEAD_AFTER_MS        horizon before a dead letter, default 72 h, clamped to 5 min .. 30 days
 *   OUTBOX_PARKED_RETRY_MS      parked-phase base cadence, default 30 min
 *   OUTBOX_BREAKER_THRESHOLD    consecutive failures per (organisation, target) before the breaker opens, default 5
 *   OUTBOX_BREAKER_COOLDOWN_MS  how long the breaker stays open before ONE probe is allowed, default 30 s
 */
export const OUTBOX_DEFAULT_DEAD_AFTER_MS = 72 * 60 * 60 * 1000;

export type OutboxResilienceConfig = { deadAfterMs: number; parkedRetryMs: number; breakerThreshold: number; breakerCooldownMs: number };

const num = (v: string | undefined, d: number, min: number, max: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && v?.trim() ? Math.min(max, Math.max(min, Math.floor(n))) : d;
};

export function outboxResilienceConfig(env: NodeJS.ProcessEnv = process.env): OutboxResilienceConfig {
  return {
    deadAfterMs: num(env.OUTBOX_DEAD_AFTER_MS, OUTBOX_DEFAULT_DEAD_AFTER_MS, 5 * 60_000, 30 * 24 * 3_600_000),
    parkedRetryMs: num(env.OUTBOX_PARKED_RETRY_MS, 1_800_000, 1_000, 3_600_000),
    breakerThreshold: num(env.OUTBOX_BREAKER_THRESHOLD, 5, 1, 1000),
    breakerCooldownMs: num(env.OUTBOX_BREAKER_COOLDOWN_MS, 30_000, 100, 3_600_000),
  };
}

/** Equal jitter: half fixed, half random, so a herd of rows spreads over [base/2, base]. `random` returns [0,1). */
export function outboxRetryDelayMs(attempts: number, maxFastAttempts: number, cfg: OutboxResilienceConfig, random: () => number = Math.random): number {
  const base = attempts >= maxFastAttempts ? cfg.parkedRetryMs : Math.min(2 ** attempts * 5_000, 15 * 60_000);
  return Math.floor(base / 2 + random() * (base / 2));
}

export const outboxIsParked = (attempts: number, maxFastAttempts: number): boolean => attempts >= maxFastAttempts;

/** The horizon runs from the replay anchor when an operator replayed a dead letter, else from the moment the event happened. */
export function outboxPastHorizon(row: { occurredAt: Date; lastReplayedAt?: Date | null }, nowMs: number, cfg: OutboxResilienceConfig): boolean {
  return nowMs - (row.lastReplayedAt ?? row.occurredAt).getTime() >= cfg.deadAfterMs;
}

/** Breaker key: one receiver configuration is per organisation and target, so one organisation's bad callback never stops another's events. */
export const outboxBreakerKey = (r: { orgId: string; target: string }): string => `${r.orgId}|${r.target}`;

/** Open after N consecutive failures; after the cooldown ONE probe is let through (half-open); a success closes it. */
export class OutboxBreaker {
  private readonly state = new Map<string, { fails: number; openUntil: number; probing: boolean }>();
  constructor(private readonly cfg: () => OutboxResilienceConfig) {}

  allow(key: string, nowMs: number): boolean {
    const s = this.state.get(key);
    if (!s || s.fails < this.cfg().breakerThreshold) return true;
    if (nowMs < s.openUntil || s.probing) return false;
    s.probing = true;
    return true;
  }
  /** an allowed delivery ended without an outcome (skipped): let the next one probe */
  release(key: string): void {
    const s = this.state.get(key);
    if (s) s.probing = false;
  }
  success(key: string): void { this.state.delete(key); }
  /** true only when this failure moved the breaker from closed to open (a failed probe re-opens silently) */
  failure(key: string, nowMs: number): boolean {
    const c = this.cfg();
    const s = this.state.get(key) ?? { fails: 0, openUntil: 0, probing: false };
    s.fails += 1;
    s.probing = false;
    if (s.fails >= c.breakerThreshold) s.openUntil = nowMs + c.breakerCooldownMs;
    this.state.set(key, s);
    return s.fails === c.breakerThreshold;
  }
  openKeys(): string[] { return [...this.state.entries()].filter(([, s]) => s.fails >= this.cfg().breakerThreshold).map(([k]) => k); }
}
