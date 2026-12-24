
/**
 * Last-known-good (LKG) policy for the control-plane flag snapshot (service separation, stage 1).
 *
 * The product persists the last verified snapshot (FlagSnapshotCache) and keeps serving it while the control plane or the marketplace is down.
 * Rules, all fail closed, never fail open:
 *  - no snapshot and no cache: code defaults, launch-locked flags OFF (unchanged engine behaviour);
 *  - refresh failing, cache younger than the max age (state "stale"): serve the cache; a time-boxed restriction that was in force when the cache was last confirmed stays in force;
 *  - cache older than the max age (state "expired"): same, and every launch-locked flag is forced OFF until a fresh snapshot arrives. Other flags keep their cached value (an OFF never turns ON).
 *  - a persisted row that fails its signature, or belongs to another product, is discarded.
 * The age limit applies only when polling is on (FLAGS_POLL_ENABLED=true); with polling off nothing is expected to refresh the cache.
 * Logs and the status carry versions, ages and counts only: no flag values per organisation, no person data.
 */
export type LkgState = "none" | "static" | "live" | "stale" | "expired";

export interface LkgPolicy {
  maxAgeMs: number;
  fetchTimeoutMs: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
}

export const LKG_DEFAULT_MAX_AGE_MS = 24 * 3_600_000;
const MIN_MAX_AGE_MS = 60_000;
const MAX_MAX_AGE_MS = 30 * 24 * 3_600_000;

function num(v: string | undefined, def: number, min: number, max: number): number {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : def;
}

/** KIORLY_FLAGS_LKG_MAX_AGE_MS (60 s to 30 d, default 24 h), KIORLY_FLAGS_FETCH_TIMEOUT_MS (default 5 s). Out-of-range values fall back to the default. */
export function lkgPolicy(env: Record<string, string | undefined> = process.env): LkgPolicy {
  return {
    maxAgeMs: num(env.KIORLY_FLAGS_LKG_MAX_AGE_MS, LKG_DEFAULT_MAX_AGE_MS, MIN_MAX_AGE_MS, MAX_MAX_AGE_MS),
    fetchTimeoutMs: num(env.KIORLY_FLAGS_FETCH_TIMEOUT_MS, 5_000, 200, 60_000),
    backoffBaseMs: 5_000,
    backoffMaxMs: 300_000,
  };
}

export function lkgState(i: { hasSnapshot: boolean; pollingOn: boolean; lastConfirmedAt: number | null; lastRefreshOk: boolean; now: number; maxAgeMs: number }): LkgState {
  if (!i.hasSnapshot) return "none";
  if (!i.pollingOn) return "static";
  if (i.lastConfirmedAt === null || i.now - i.lastConfirmedAt > i.maxAgeMs) return "expired";
  return i.lastRefreshOk ? "live" : "stale";
}

/** Exponential backoff for the poll loop: base * 2^(failures-1), capped. 0 failures: 0. */
export function lkgBackoffMs(failures: number, p: Pick<LkgPolicy, "backoffBaseMs" | "backoffMaxMs">): number {
  if (failures <= 0) return 0;
  return Math.min(p.backoffMaxMs, p.backoffBaseMs * 2 ** Math.min(failures - 1, 16));
}

interface FlagRow { key: string; launchLocked?: boolean; gateSatisfied?: boolean; expiresAt?: string }
interface SnapshotLike { flags: FlagRow[] }

/**
 * The view of a cached snapshot served while it cannot be confirmed. Pure; returns a copy.
 * - restrictions whose expiry passed after the last confirmation stay in force (an expired override must not open a flag on stale data);
 * - in state "expired" every launch-locked flag (snapshot value, else code default) is forced to gate-not-satisfied.
 */
export function degradedView<S extends SnapshotLike>(snap: S, o: { state: "stale" | "expired"; lastConfirmedAt: number | null; codeLocked: (key: string) => boolean; hold?: (flag: FlagRow) => boolean }): S {
  const flags = snap.flags.map((f) => {
    let out: FlagRow = f;
    if (f.expiresAt) {
      const exp = Date.parse(f.expiresAt);
      if (Number.isFinite(exp) && (o.lastConfirmedAt === null || exp > o.lastConfirmedAt)) { const { expiresAt: _drop, ...rest } = f; out = rest as FlagRow; }
    }
    // expired: a launch-locked flag closes unless the caller's per-flag rule (AH-C4 G4 extension for an already-satisfied, non-MFA flag) keeps it
    if (o.state === "expired" && (out.launchLocked ?? o.codeLocked(out.key)) && (o.hold ? o.hold(out) : true)) out = { ...out, launchLocked: true, gateSatisfied: false };
    return out;
  });
  return { ...snap, flags };
}

export interface LkgStatus {
  product: string;
  state: LkgState;
  version: string | number | null;
  ageMs: number | null;
  maxAgeMs: number;
  consecutiveFailures: number;
  counters: Record<"refreshOk" | "refreshNotModified" | "refreshFailed" | "restored" | "restoreRejected" | "persistFailed", number>;
}

const registry = new Map<string, () => LkgStatus>();
/** Process-wide read access for the internal health route (the service registers itself on init). */
export function registerLkgStatus(product: string, read: () => LkgStatus): void { registry.set(product, read); }
export function readLkgStatus(): LkgStatus[] { return [...registry.values()].map((r) => r()); }
