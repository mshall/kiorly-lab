// The ONLY file that writes the previous brand spelling: values the control plane and the pinned @kiorly/contracts / engines still key on.
// Delete the pairs when the contracts 2.0.0 / engines 1.0.0 libs cutover lands (a separate PR).

/** Stored (control-plane) key of the Kiorly bookings flag; the Kiorly-named alias `lab.kiorly_bookings` resolves to it (FLAG_ALIASES). */
export const BOOKINGS_FLAG_STORED_KEY = "lab.kiorex_bookings" as const;

/** providerOnboarding OperatingMode marketplace value and the reference-feed contract id, as the pinned libs validate them. */
export const OPERATING_MODE_MARKETPLACE = "KIOREX_MARKETPLACE" as const;
export const OPERATING_MODE_STANDALONE = "KIORLY_STANDALONE" as const;
export const REFERENCE_FEED_CONTRACT = "kiorex.reference-feed.v1" as const;

/**
 * Append-only history (AuditLog rows are never rewritten) keeps the action / entity names it was written with. Readers of the latest
 * snapshot or marker therefore match the Kiorly name and the previous spelling; writers use the Kiorly name only.
 */
export const withPreviousSpelling = (v: string): string[] => [v, v.replace(/kiorly/g, "kiorex").replace(/Kiorly/g, "Kiorex")];

/** Enum values of the pinned @kiorly/contracts Lab* events that still carry the previous spelling (deep-mapped on every outbound envelope). */
const WIRE_VALUES: Readonly<Record<string, string>> = { KIORLY_BOOKING: "KIOREX_BOOKING", KIORLY_VAULT: "KIOREX_VAULT" };
export function toWire<T>(v: T): T {
  if (typeof v === "string") return (WIRE_VALUES[v] ?? v) as unknown as T;
  if (Array.isArray(v)) return v.map(toWire) as unknown as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toWire(x)])) as T;
  return v;
}
/** Inbound: a client still on the previous contract sends the old spelling; map it to the Kiorly name (removed with the contracts 2.0.0 cutover). */
const INBOUND = Object.fromEntries(Object.entries(WIRE_VALUES).map(([k, x]) => [x, k]));
export const fromWire = <T extends string>(v: T): T => ((INBOUND[v] ?? v) as T);
export const WIRE_SOURCE_VALUES = Object.values(WIRE_VALUES);

/** Stored (control-plane catalogue) key of the hub ingress flag, which another product owns; `kiorly.comms_ingress` resolves to it. */
export const COMMS_INGRESS_FLAG_STORED_KEY = "kiorex.comms_ingress" as const;
