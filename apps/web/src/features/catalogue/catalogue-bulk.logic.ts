/** Pure helpers of the catalogue reset and import screens (unit tested). The API enforces every rule again; this only decides what is shown and enabled. */
export interface ResetSummary {
  confirmName: string; confirmWord: string; undoDays: number;
  remove: { tests: number; activeTests: number; panels: number; prices: number };
  keep: { orders: number; invoices: number; results: number; resultFields: number; referenceIntervals: number; referenceList: number };
  openOrders: { count: number; examples: string[] };
  kiorexConnected: boolean;
  undo: { id: string; kind: string; createdAt: string; expiresAt: string; undoable: boolean; counts: { tests: number; panels: number; prices: number; openOrders: number } } | null;
}

const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
/** The lab name or the confirmation word, ignoring case, spacing and Unicode form (an Arabic lab name typed on any keyboard). */
export const confirmMatches = (typed: string, name: string, word: string): boolean => { const t = norm(typed); return t !== "" && (t === norm(name) || t === norm(word)); };

export interface ResetGate { typed: string; summary: ResetSummary | undefined; ackOpenOrders: boolean; pending: boolean }
/** The destructive button is enabled only when the summary is loaded, there is something to reset, the confirmation matches and open orders are acknowledged. */
export function canReset(g: ResetGate): boolean {
  const s = g.summary;
  if (!s || g.pending) return false;
  if (s.remove.tests + s.remove.panels === 0) return false;
  if (!confirmMatches(g.typed, s.confirmName, s.confirmWord)) return false;
  if (s.openOrders.count > 0 && !g.ackOpenOrders) return false;
  return true;
}

export const daysLeft = (expiresAt: string, now = Date.now()) => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 86_400_000));

export type Mode = "ADD_ONLY" | "UPDATE" | "REPLACE";
export const FIELDS = ["code", "nameEn", "nameAr", "loincCode", "specimenType", "unit", "price", "tatMinutes", "section", "container", "volumeMl", "fastingRequired"] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, number | null>>;
export const REQUIRED: readonly Field[] = ["code", "nameEn", "specimenType", "price"];

/** Same rule as the API: what must be mapped before a dry run makes sense. */
export function missingFields(m: Mapping, mode: Mode): Field[] {
  const miss: Field[] = [];
  if (m.code == null) miss.push("code");
  if (m.nameEn == null && m.nameAr == null) miss.push("nameEn");
  if (mode !== "UPDATE") { if (m.price == null) miss.push("price"); if (m.specimenType == null) miss.push("specimenType"); }
  return miss;
}

export interface PlanSummary { rows: number; create: number; update: number; unchanged: number; skip: number; errors: number; warnings: number }
/** Rows that will be written when "import valid rows only" is chosen, or all when the file is clean. */
export const writableRows = (s: PlanSummary) => s.create + s.update;

export interface ApplyGate { summary: PlanSummary | undefined; stale: boolean; pending: boolean; skipInvalid: boolean; mode: Mode; typed: string; confirmName: string; confirmWord: string; ackOpenOrders: boolean; openOrders: number }
export function canApply(g: ApplyGate): boolean {
  const s = g.summary;
  if (!s || g.pending || g.stale) return false;
  if (s.errors > 0 && !g.skipInvalid) return false;
  if (g.mode === "REPLACE") {
    if (!confirmMatches(g.typed, g.confirmName, g.confirmWord)) return false;
    if (g.openOrders > 0 && !g.ackOpenOrders) return false;
    return s.create > 0;
  }
  return writableRows(s) > 0;
}

/** File to base64 without a giant intermediate string array (chunks). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
