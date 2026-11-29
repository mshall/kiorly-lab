/** Pure rules of the electronic lab order intake (ADR-088). */
export interface OrderTest { code?: string; loincNum?: string; nameEn: string; specimenType?: string; fasting?: boolean }
export const rootOf = (labOrderId: string): string => labOrderId.replace(/:v\d+$/, "");
export const testKey = (t: OrderTest): string => (t.code ?? t.loincNum ?? t.nameEn).trim().toUpperCase();

export type IntakeVerdict = { ok: true } | { ok: false; reason: "PRESCRIBER_NOT_VERIFIED" | "ISSUED_IN_FUTURE" | "UNTRUSTED_LEVEL" | "VERSION_MISMATCH" };

/**
 * Fail-closed verification of an issued order at the laboratory. The Lab cannot recompute the issuer's canonical digest (that format belongs to the issuer), so it
 * relies on: a verified practitioner licence stated by the issuer, a sane issue time, a consistent version, and immutability of every version once received.
 */
export function verifyIssued(d: { version: number; labOrderId: string; issuedAt: string; prescriber?: { licenceVerified?: boolean }; trustLevel?: string }, now = new Date()): IntakeVerdict {
  if (d.prescriber?.licenceVerified !== true) return { ok: false, reason: "PRESCRIBER_NOT_VERIFIED" };
  if (Date.parse(d.issuedAt) > now.getTime() + 5 * 60_000) return { ok: false, reason: "ISSUED_IN_FUTURE" };
  const m = /:v(\d+)$/.exec(d.labOrderId);
  if ((m ? Number(m[1]) : 1) !== d.version) return { ok: false, reason: "VERSION_MISMATCH" };
  return { ok: true };
}

/** Honest wording for each trust level; PLATFORM_ATTESTED is never presented as a legal signature (D-L04 default). */
export const trustLabel = (t?: string | null): string => (t === "LEGALLY_SIGNED" ? "Legally signed by the practitioner" : t === "PRACTITIONER_SIGNED" ? "Signed by the practitioner" : "Attested by the platform (not a legally recognised signature)");

/** Duplicate detection: same patient reference and the same set of tests from a different order within the window. */
export function sameTestSet(a: OrderTest[], b: OrderTest[]): boolean {
  const x = new Set(a.map(testKey)), y = new Set(b.map(testKey));
  return x.size === y.size && [...x].every((k) => y.has(k));
}
export const DUPLICATE_WINDOW_MS = 24 * 3_600_000;

/** Difference between two versions of the same order, for the amendment review. Nothing is applied automatically. */
export function diffTests(oldT: OrderTest[], newT: OrderTest[]) {
  const o = new Map(oldT.map((t) => [testKey(t), t])), n = new Map(newT.map((t) => [testKey(t), t]));
  return { added: [...n.keys()].filter((k) => !o.has(k)), removed: [...o.keys()].filter((k) => !n.has(k)), kept: [...n.keys()].filter((k) => o.has(k)) };
}
