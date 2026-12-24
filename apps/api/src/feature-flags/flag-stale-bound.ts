/**
 * AH-C4 G4: Lab's settings for the opt-in staleness bound (the hold itself, `holdsFlagOff` and the launch-locked closing of an EXPIRED snapshot, is the shared
 * `@kiorly/flag-snapshot` consumer: this repository keeps no copy of it).
 *
 *  - `KIORLY_FLAGS_MAX_STALE_MS`: age after which the last good snapshot is EXPIRED and launch-locked flags are held OFF. UNSET (or 0, or invalid) = no bound
 *    unless polling is on (then the 24 h last-known-good default, `resolveMaxStaleMs`). Lab's parser treats an invalid value as "no bound" (the shared parser
 *    would take the 24 h default), so the rule is kept here (D-PHA-3).
 *  - `KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS`: opt-in longer bound for launch-locked flags whose gate was already satisfied in the last-known snapshot and that
 *    are not MFA-gated. Unset, invalid, or not above the base bound = no extension (the shared parser, re-exported). The proposed 72 h value awaits founder
 *    decision D4: it is NOT set anywhere.
 *  - The hold only ever closes (or declines to close) a flag; it never opens one.
 */
export { parseGateSatisfiedMaxStaleMs } from "@kiorly/flag-snapshot";

/** Lab reports FRESH while the shared consumer says FRESH or STALE (STALE only gates the sticky OFF). */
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
