/**
 * AH-C4 G4: opt-in staleness bound and launch-locked hold for a product that consumes the Kiorly flag snapshot.
 * Same semantics as Clinic `kiorly-flag-snapshot.service.ts` (`maxStaleMs`, `gateSatisfiedMaxStaleMs`, `cacheState`, `holdsFlagOff`), written as
 * pure functions over the snapshot.
 *
 *  - `KIORLY_FLAGS_MAX_STALE_MS`: age after which the last good snapshot is EXPIRED and launch-locked flags are held OFF. UNSET (or 0, or
 *    invalid) = no bound: today's fail-static behaviour, unchanged. (Clinic ships a 24 h default; this product does not, on purpose, so
 *    merging this changes nothing until an operator sets it.)
 *  - `KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS`: opt-in longer bound for launch-locked flags whose gate was already satisfied in the
 *    last-known snapshot and that are not MFA-gated. Unset, invalid, or not above the base bound = no extension. The proposed 72 h value
 *    awaits founder decision D4: it is NOT set anywhere.
 *  - The hold only ever closes (or declines to close) a flag; it never opens one. Ordinary (not launch-locked) flags keep the code default
 *    ON and their last-known OFFs. COLD (no snapshot) is already closed for launch-locked flags by the evaluator (no_snapshot_launch_locked).
 *
 * TODO(shared): this logic is duplicated between kiorly-pharmacy and kiorly-lab (and Clinic). Extract it to kiorly-backend-components /
 * the contracts evaluator once the shared flag-consumer library exists (AH-C4 PR plan item 3); no such module exists today.
 */
import { FLAG_CATALOGUE } from "@kiorly/contracts";
import type { FlagSnapshot } from "./flag-snapshot";

export type FlagCacheState = "UNMANAGED" | "COLD" | "FRESH" | "EXPIRED";

/** Base bound in ms, or null when unset/0/invalid (no bound). */
export function parseMaxStaleMs(raw: string | undefined): number | null {
  const v = raw?.trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * The base bound as the service applies it: an explicit KIORLY_FLAGS_MAX_STALE_MS wins (0 or invalid = no bound); when it is unset the product's
 * last-known-good default applies (24 h while polling is on, `defaultMs`; null otherwise). Without a control plane (`applies` false) there is no bound.
 */
export function resolveMaxStaleMs(raw: string | undefined, defaultMs: number | null, applies = true): number | null {
  if (!applies) return null;
  return raw?.trim() ? parseMaxStaleMs(raw) : defaultMs;
}

/** Extended bound for already-satisfied launch-locked flags, or null (no extension) unless it is strictly above the base bound. */
export function parseGateSatisfiedMaxStaleMs(raw: string | undefined, base: number | null): number | null {
  const v = raw?.trim();
  if (base == null || !v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > base ? n : null;
}

const MFA_GATED = new Set(
  (FLAG_CATALOGUE as readonly { key: string; gate?: string | null }[]).filter((f) => /mfa/i.test(f.gate ?? "")).map((f) => f.key),
);
/** MFA-gated flags (catalogue `gate` mentions MFA) are human-only: never held open past the base bound. */
export const isMfaGatedKey = (key: string): boolean => MFA_GATED.has(key);

export function cacheStateOf(i: { managed: boolean; hasSnapshot: boolean; ageMs: number | null; maxStaleMs: number | null }): FlagCacheState {
  if (!i.hasSnapshot) return i.managed ? "COLD" : "UNMANAGED";
  if (!i.managed || i.maxStaleMs == null || i.ageMs == null) return "FRESH";
  return i.ageMs > i.maxStaleMs ? "EXPIRED" : "FRESH";
}

/** True when a launch-locked flag must be held OFF at this cache state. Never opens anything. */
export function holdsFlagOff(i: { state: FlagCacheState; ageMs: number | null; extMs: number | null; mfaGated: boolean; gateSatisfied: boolean }): boolean {
  if (i.state === "COLD") return true;
  if (i.state !== "EXPIRED") return false;
  if (i.extMs == null || i.mfaGated || !i.gateSatisfied) return true;
  return i.ageMs == null || i.ageMs > i.extMs;
}

/**
 * The snapshot the evaluator should see: the same object when nothing is held (default path untouched); when EXPIRED, a copy in which every held
 * launch-locked flag is marked gate-unsatisfied. `isLockedDefault` supplies the code default for flags whose snapshot row omits `launchLocked`.
 */
export function applyLaunchLockedHold(
  snapshot: FlagSnapshot | null,
  i: { state: FlagCacheState; ageMs: number | null; extMs: number | null; isLockedDefault: (key: string) => boolean },
): FlagSnapshot | null {
  if (!snapshot || i.state !== "EXPIRED") return snapshot;
  const flags = snapshot.flags.map((f) => {
    const locked = (f as { launchLocked?: boolean }).launchLocked ?? i.isLockedDefault(f.key);
    if (!locked) return f;
    const held = holdsFlagOff({ state: i.state, ageMs: i.ageMs, extMs: i.extMs, mfaGated: isMfaGatedKey(f.key), gateSatisfied: f.gateSatisfied === true });
    return held ? { ...f, launchLocked: true, gateSatisfied: false } : f;
  });
  return { ...snapshot, flags };
}
