/** Pure helpers of the Reference tests tab (unit tested). The API enforces every rule again; this decides what is shown. */
export interface RefTest {
  itemKey: string; version: number; status: "ACTIVE" | "WITHDRAWN"; loincNum: string; nameEn: string; nameAr: string | null; shortName: string | null; component: string | null; system: string | null; scale: string | null; loincClass: string | null;
  exampleUcumUnits: string | null; loincStatus: string | null; externalCopyrightNotice: string | null; loincVersion: string | null; sourceAsOf: string; licenceCode: string; suggestedSection: string; adoptedTestId: string | null;
}
export interface RefStatus {
  kind: string; configured: boolean; empty: boolean; name: string; licenceCode: string | null; snapshotSeq: number; attributionText: string; loincNotice: string; loincVersion: string | null; asOf: string | null; itemCount: number;
  lastSyncAt: string | null; lastAttemptAt: string | null; lastStatus: "NEVER" | "OK" | "FAILED"; lastError: string | null;
}
export type EmptyReason = "licensing" | "notConfigured" | "failed" | null;
/** Why the list is empty, for the right message: never "no results" when nothing was ever loaded. */
export function emptyReason(s: RefStatus | undefined): EmptyReason {
  if (!s || !s.empty) return null;
  if (s.lastStatus === "FAILED" && s.snapshotSeq === 0) return "failed";
  if (!s.configured && s.snapshotSeq === 0 && s.lastStatus === "NEVER") return "notConfigured";
  return "licensing";
}
export const adoptBody = (f: { code: string; nameEn: string; nameAr: string; specimenType: string; section: string; price: string; tatMinutes: string; unit: string; fastingRequired: boolean }) => ({
  code: f.code.trim(), nameEn: f.nameEn.trim() || undefined, nameAr: f.nameAr.trim() || undefined, specimenType: f.specimenType.trim(), section: f.section, price: Number(f.price),
  ...(f.tatMinutes.trim() ? { tatMinutes: Number(f.tatMinutes) } : {}), ...(f.unit.trim() ? { unit: f.unit.trim() } : {}), ...(f.fastingRequired ? { fastingRequired: true } : {}),
});
