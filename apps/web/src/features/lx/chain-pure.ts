/** Pure helpers of the FHIR export, central procurement and consolidated accounting screens (free of React so unit tests can load them). */

export const FHIR_TYPES = ["Patient", "ServiceRequest", "Specimen", "Observation", "DiagnosticReport"] as const;
export type FhirType = (typeof FHIR_TYPES)[number];
/** Resources whose search accepts `patient=` (the Patient search does not). */
export const FHIR_PATIENT_FILTER: Record<FhirType, boolean> = { Patient: false, ServiceRequest: true, Specimen: true, Observation: true, DiagnosticReport: true };

/** Clamps `_count` to the API's 1..100 and `_page` to 1 or more; anything not a number falls back to the API defaults. */
export function fhirQuery(o: { patient?: string; count?: string | number; page?: string | number }): string {
  const n = (v: string | number | undefined, d: number) => { const x = Math.trunc(Number(v)); return Number.isFinite(x) && x > 0 ? x : d; };
  const p = new URLSearchParams();
  const patient = (o.patient ?? "").trim();
  if (patient) p.set("patient", patient);
  p.set("_count", String(Math.min(n(o.count, 50), 100)));
  p.set("_page", String(n(o.page, 1)));
  return p.toString();
}
export const fhirSearchPath = (type: FhirType, o: Parameters<typeof fhirQuery>[0]) => `/fhir/${type}?${fhirQuery({ ...o, patient: FHIR_PATIENT_FILTER[type] ? o.patient : "" })}`;
export const fhirFileName = (type: string, page: number | string, id?: string) => (id ? `fhir-${type}-${id}.json` : `fhir-${type}-page${page}.json`);

/** What a Bundle holds, without ever inventing a total the server did not send. */
export function bundleSummary(b: any): { count: number; hasNext: boolean; total: number | null; byType: Record<string, number> } {
  const entries: any[] = Array.isArray(b?.entry) ? b.entry : [];
  const byType: Record<string, number> = {};
  for (const e of entries) { const t = String(e?.resource?.resourceType ?? "?"); byType[t] = (byType[t] ?? 0) + 1; }
  return { count: entries.length, hasNext: Array.isArray(b?.link) && b.link.some((l: any) => l?.relation === "next"), total: typeof b?.total === "number" ? b.total : null, byType };
}

/** Pretty JSON cut to a preview size (the file download always has everything). */
export function previewJson(v: unknown, max = 6000): { text: string; cut: boolean } {
  const s = JSON.stringify(v, null, 2) ?? "";
  return s.length > max ? { text: s.slice(0, max), cut: true } : { text: s, cut: false };
}

/** Nav rule for a switchable module: members who may use it see it when its switch is ON; people who can change settings also see it while OFF so they can turn it on. While the switch state is unknown nothing is shown. */
export function moduleNavVisible(switchOn: boolean | undefined, canManageSettings: boolean): boolean {
  if (switchOn === undefined) return canManageSettings;
  return switchOn || canManageSettings;
}

export interface ProcRequestLike { status: string; requestedBy?: string | null }
/** Maker-checker: the person who requested may not approve or reject (the API refuses too, with SELF_APPROVAL_NOT_ALLOWED). */
export const isOwnRequest = (r: ProcRequestLike, myId: string | undefined): boolean => Boolean(myId) && r.requestedBy === myId;
export const canDecide = (r: ProcRequestLike, myId: string | undefined, mayApprove: boolean): boolean => mayApprove && r.status === "SUBMITTED" && !isOwnRequest(r, myId);
export const canSubmit = (r: ProcRequestLike): boolean => r.status === "DRAFT";
export const canCancel = (r: ProcRequestLike): boolean => r.status === "DRAFT" || r.status === "SUBMITTED" || r.status === "APPROVED";

export interface DraftLine { itemId: string; qty: string }
/** Merges duplicate items, drops empty rows and returns the first problem key (or the lines to send). */
export function validateLines(lines: DraftLine[]): { ok: true; lines: { itemId: string; qty: number }[] } | { ok: false; error: "none" | "qty" } {
  const used = lines.filter((l) => l.itemId || l.qty.trim());
  if (!used.length) return { ok: false, error: "none" };
  const merged = new Map<string, number>();
  for (const l of used) {
    const q = Number(l.qty);
    if (!l.itemId || !Number.isFinite(q) || q <= 0 || q > 1_000_000) return { ok: false, error: "qty" };
    merged.set(l.itemId, (merged.get(l.itemId) ?? 0) + q);
  }
  return { ok: true, lines: [...merged].map(([itemId, qty]) => ({ itemId, qty })) };
}

/** Date range for the accounting summary: default last 30 days; a start after the end is rejected. */
export const rangeBad = (from: string, to: string): boolean => !from || !to || from > to;
