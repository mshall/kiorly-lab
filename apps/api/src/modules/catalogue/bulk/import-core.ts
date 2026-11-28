import { createHash } from "node:crypto";
import { isValidLoincNum } from "@kiorex/contracts";
import { parseCsv } from "../../../common/csv";
import { readXlsx, XlsxError } from "./xlsx";

/**
 * Pure logic of the catalogue import (CSV or Excel): decode, table, column mapping with auto-detect, per-row validation and the plan (create / update / unchanged / skip).
 * No database access here: the service hands in the lab's existing tests. Reference intervals are never part of an import (a lab's intervals are its own).
 */
export const LIMITS = { maxFileBytes: 3_000_000, maxRows: 5000, maxCols: 60, maxIssuesStored: 5000 } as const;

export type ImportMode = "ADD_ONLY" | "UPDATE" | "REPLACE";
export const IMPORT_MODES: readonly ImportMode[] = ["ADD_ONLY", "UPDATE", "REPLACE"];

export const FIELDS = ["code", "nameEn", "nameAr", "loincCode", "specimenType", "unit", "price", "tatMinutes", "section", "container", "volumeMl", "fastingRequired"] as const;
export type Field = (typeof FIELDS)[number];
/** code, nameEn and price are needed for every new test; the specimen too (a test cannot be ordered without one). */
export const REQUIRED_FOR_NEW: readonly Field[] = ["code", "nameEn", "specimenType", "price"];
export type Mapping = Partial<Record<Field, number | null>>;

export const SECTIONS = ["GENERAL", "HEMATOLOGY", "CHEMISTRY", "IMMUNOLOGY", "SEROLOGY", "COAGULATION", "URINALYSIS", "MICROBIOLOGY", "HISTOPATHOLOGY", "CYTOLOGY", "MOLECULAR"] as const;
export type Section = (typeof SECTIONS)[number];

// ───────────────────────────── file to table ─────────────────────────────

export class ImportFileError extends Error {
  constructor(public readonly code: string, message: string, public readonly extra: Record<string, unknown> = {}) { super(message); }
}

/** UTF-8 (with or without BOM), UTF-16 (BOM) and, as the last resort, Windows-1256 (what older Arabic Excel writes for "CSV"). Never guesses on valid UTF-8. */
export function decodeText(buf: Uint8Array): { text: string; encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1256" } {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(buf.subarray(2)), encoding: "utf-16le" };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(buf.subarray(2)), encoding: "utf-16be" };
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, ""), encoding: "utf-8" }; } catch { /* not UTF-8 */ }
  return { text: new TextDecoder("windows-1256").decode(buf), encoding: "windows-1256" };
}

/** Comma, semicolon (Excel in Arabic and European locales) or tab: the one used most on the header line, outside quotes. */
export function detectDelimiter(text: string): string {
  const head = text.replace(/^﻿/, "").split(/\r\n|\n|\r/, 1)[0] ?? "";
  const count = (d: string) => { let n = 0, q = false; for (const ch of head) { if (ch === '"') q = !q; else if (!q && ch === d) n++; } return n; };
  const best = [",", ";", "\t"].map((d) => ({ d, n: count(d) })).sort((a, b) => b.n - a.n)[0]!;
  return best.n > 0 ? best.d : ",";
}

export type FileFormat = "csv" | "xlsx";
export interface Sheet { headers: string[]; rows: string[][]; rowNos: number[]; format: FileFormat; encoding?: string; sheetName?: string }

const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F​-‏‪-‮⁦-⁩﻿]/g, "").normalize("NFC").trim();

export const sha256 = (buf: Uint8Array) => createHash("sha256").update(buf).digest("hex");

/** Detects csv or xlsx from the content (zip signature) and the name; returns headers and data rows with their original row numbers (header = row 1). */
export function readSheet(filename: string, buf: Uint8Array): Sheet {
  if (buf.length === 0) throw new ImportFileError("FILE_EMPTY", "The file is empty");
  if (buf.length > LIMITS.maxFileBytes) throw new ImportFileError("FILE_TOO_LARGE", `The file is larger than ${Math.round(LIMITS.maxFileBytes / 1_000_000)} MB`, { maxBytes: LIMITS.maxFileBytes });
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  if (ext === "xls") throw new ImportFileError("FILE_TYPE_UNSUPPORTED", "Old .xls files are not supported: save the sheet as .xlsx or CSV");
  if (ext && !["csv", "txt", "xlsx"].includes(ext)) throw new ImportFileError("FILE_TYPE_UNSUPPORTED", "Upload a .csv or .xlsx file");
  let all: string[][];
  let format: FileFormat;
  let encoding: string | undefined;
  let sheetName: string | undefined;
  if (isZip) {
    format = "xlsx";
    try {
      const r = readXlsx(buf, { maxRows: LIMITS.maxRows + 50, maxCols: LIMITS.maxCols });
      all = r.rows; sheetName = r.sheetName;
    } catch (e) {
      if (e instanceof XlsxError) throw new ImportFileError(e.code, e.message);
      throw e;
    }
  } else {
    if (ext === "xlsx") throw new ImportFileError("XLSX_INVALID", "This is not a valid .xlsx file");
    format = "csv";
    const d = decodeText(buf); encoding = d.encoding;
    try { all = parseCsv(d.text, detectDelimiter(d.text)); } catch (e) { throw new ImportFileError("CSV_INVALID", (e as Error).message); }
  }
  if (!all.length) throw new ImportFileError("FILE_EMPTY", "The file has no rows");
  // row numbers are the position in the file as the person sees it (blank lines are skipped by the parsers, so numbering is by data order from the header)
  const headers = all[0]!.slice(0, LIMITS.maxCols).map((h) => clean(h));
  if (headers.every((h) => h === "")) throw new ImportFileError("HEADER_MISSING", "The first row must contain the column names");
  const body = all.slice(1);
  if (body.length > LIMITS.maxRows) throw new ImportFileError("TOO_MANY_ROWS", `At most ${LIMITS.maxRows} rows per import`, { max: LIMITS.maxRows, rows: body.length });
  return { headers, rows: body.map((r) => headers.map((_h, i) => clean(r[i] ?? ""))), rowNos: body.map((_r, i) => i + 2), format, encoding, sheetName };
}

// ───────────────────────────── column mapping ─────────────────────────────

/** Lower case, no diacritics, digits and letters (Latin and Arabic) only. */
export const normHeader = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[ً-ٰٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[^a-z0-9؀-ۿ]/g, "");

const SYNONYMS: Record<Field, string[]> = {
  code: ["code", "testcode", "test_code", "sku", "id", "testid", "analysiscode", "الكود", "كود", "رمز", "رمزالتحليل", "كودالتحليل", "رقم", "كوداختبار", "رمزالفحص"],
  nameEn: ["name", "nameen", "testname", "test", "englishname", "name_en", "testnameen", "description", "analysisname", "اسمانجليزي", "الاسمبالانجليزي", "الاسمبالانجليزيه"],
  nameAr: ["namear", "arabicname", "name_ar", "testnamear", "nameinarabic", "الاسم", "اسم", "اسمالتحليل", "الاسمبالعربي", "الاسمبالعربيه", "اسمعربي", "اسمالفحص"],
  loincCode: ["loinc", "loinccode", "loincnum", "loinc_num", "loincid", "لوينك"],
  specimenType: ["specimen", "specimentype", "sample", "sampletype", "specimen_type", "sample_type", "العينه", "نوعالعينه", "عينه"],
  unit: ["unit", "units", "uom", "resultunit", "unitofmeasure", "الوحده", "وحده", "وحدهالقياس"],
  price: ["price", "cost", "fee", "amount", "tariff", "rate", "السعر", "سعر", "التكلفه", "التكلفة", "الاجمالي"],
  tatMinutes: ["tat", "turnaround", "turnaroundtime", "tatminutes", "turnaroundminutes", "turnaround_minutes", "tat_minutes", "resulttime", "مده", "مدهالتحليل", "وقتالنتيجه", "مدهالنتيجه", "زمنالنتيجه"],
  section: ["section", "department", "dept", "category", "group", "class", "القسم", "قسم", "الفئه"],
  container: ["container", "tube", "containertype", "الحاويه", "الانبوب", "نوعالانبوب"],
  volumeMl: ["volume", "volumeml", "volume_ml", "ml", "sample_volume", "الحجم", "كميه"],
  fastingRequired: ["fasting", "fastingrequired", "fasting_required", "صيام", "يتطلبصيام"],
};
const SYN_NORM: Record<Field, Set<string>> = Object.fromEntries(FIELDS.map((f) => [f, new Set(SYNONYMS[f].map(normHeader))])) as Record<Field, Set<string>>;

/** Auto-detect: an exact synonym of the normalised header wins; each column is used at most once. Unmatched fields are null (a person maps them or leaves them out). */
export function detectMapping(headers: string[]): { mapping: Mapping; matched: Field[] } {
  const mapping: Mapping = {};
  const used = new Set<number>();
  // more specific fields first, so "name_ar" is never taken for "name"
  const order: Field[] = ["nameAr", "loincCode", "specimenType", "tatMinutes", "volumeMl", "fastingRequired", "code", "nameEn", "price", "unit", "section", "container"];
  const norm = headers.map(normHeader);
  for (const f of order) {
    const i = norm.findIndex((h, idx) => !used.has(idx) && h !== "" && SYN_NORM[f].has(h));
    mapping[f] = i >= 0 ? i : null;
    if (i >= 0) used.add(i);
  }
  // an Arabic-only "name" column (الاسم) with no English name column stays the Arabic name; the English name then falls back to it
  return { mapping, matched: FIELDS.filter((f) => mapping[f] != null) };
}

/** A mapping from the client is only trusted for column indexes inside the sheet. */
export function sanitiseMapping(m: Mapping, columns: number): Mapping {
  const out: Mapping = {};
  const seen = new Set<number>();
  for (const f of FIELDS) {
    const v = m[f];
    if (v == null) { out[f] = null; continue; }
    if (!Number.isInteger(v) || v < 0 || v >= columns) throw new ImportFileError("MAPPING_INVALID", `Column for ${f} is outside the file`, { field: f });
    if (seen.has(v)) throw new ImportFileError("MAPPING_INVALID", "One column cannot be used for two fields", { field: f });
    seen.add(v); out[f] = v;
  }
  return out;
}

// ───────────────────────────── value parsing ─────────────────────────────

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩", PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
export const westernDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d))).replace(/٫/g, ".").replace(/٬/g, ",");

/** "1,200.50", "1.200,50", "١٢٠٫٥", "120 EGP", "ج.م 95" -> number; null when it is not a number. */
export function parseAmount(raw: string): number | null {
  const token = /-?\d[\d.,]*/.exec(westernDigits(raw));
  if (!token) return null;
  let s = token[0].replace(/[.,]+$/, "");
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) { const dec = lastDot > lastComma ? "." : ","; s = dec === "." ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", "."); }
  else if (lastComma >= 0) s = /,\d{3}$/.test(s) && (s.match(/,/g) ?? []).length >= 1 && !/^\d{1,3},\d{1,2}$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  else if (lastDot >= 0 && (s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Minutes from "120", "2h", "2 hours", "90 min", "1d", "ساعتين"... Plain numbers are minutes. */
export function parseTat(raw: string): number | null {
  const s = westernDigits(raw).trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  const m = /^(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hour|hours|ساعه|ساعة|ساعات|m|min|mins|minute|minutes|دقيقه|دقيقة|دقائق|d|day|days|يوم|ايام|أيام)$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  const u = m[2]!;
  if (/^(h|hr|hrs|hour|hours|ساعه|ساعة|ساعات)$/.test(u)) return Math.round(n * 60);
  if (/^(d|day|days|يوم|ايام|أيام)$/.test(u)) return Math.round(n * 1440);
  return Math.round(n);
}

const TRUE = new Set(["true", "yes", "y", "1", "نعم", "ايوه", "أيوه", "صح"]), FALSE = new Set(["false", "no", "n", "0", "لا", "خطا", "خطأ"]);
export const parseBool = (raw: string): boolean | null => { const s = westernDigits(raw).trim().toLowerCase(); return TRUE.has(s) ? true : FALSE.has(s) ? false : null; };

const SECTION_AR: Record<string, Section> = { "الدم": "HEMATOLOGY", "هيماتولوجي": "HEMATOLOGY", "امراضالدم": "HEMATOLOGY", "كيمياء": "CHEMISTRY", "الكيمياء": "CHEMISTRY", "مناعه": "IMMUNOLOGY", "المناعه": "IMMUNOLOGY", "سيرولوجي": "SEROLOGY", "تجلط": "COAGULATION", "بول": "URINALYSIS", "ميكروبيولوجي": "MICROBIOLOGY", "باثولوجي": "HISTOPATHOLOGY", "سيتولوجي": "CYTOLOGY", "جزيئي": "MOLECULAR", "عام": "GENERAL" };
export function parseSection(raw: string): Section | null {
  const s = raw.trim();
  const up = s.toUpperCase().replace(/[\s-]+/g, "_");
  if ((SECTIONS as readonly string[]).includes(up)) return up as Section;
  const alias: Record<string, Section> = { HEMATOLOGY: "HEMATOLOGY", HAEMATOLOGY: "HEMATOLOGY", BIOCHEMISTRY: "CHEMISTRY", CLINICAL_CHEMISTRY: "CHEMISTRY", MICRO: "MICROBIOLOGY", HISTO: "HISTOPATHOLOGY", HISTOLOGY: "HISTOPATHOLOGY", SEROLOGY_IMMUNOLOGY: "SEROLOGY", URINE: "URINALYSIS", COAG: "COAGULATION" };
  return alias[up] ?? SECTION_AR[normHeader(s)] ?? null;
}

// ───────────────────────────── plan ─────────────────────────────

export interface ExistingTest {
  id: string; code: string; nameEn: string; nameAr: string | null; specimenType: string; container: string | null; volumeMl: number | null; fastingRequired: boolean; tatMinutes: number | null;
  price: number; section: string; loincCode: string | null; referenceItemId: string | null; analyteCount: number; singleAnalyteUnit: string | null;
}

export interface RowValues {
  code?: string; nameEn?: string; nameAr?: string; loincCode?: string; specimenType?: string; unit?: string; price?: number; tatMinutes?: number; section?: Section; container?: string; volumeMl?: number; fastingRequired?: boolean;
}
export type Action = "CREATE" | "UPDATE" | "UNCHANGED" | "SKIP" | "ERROR";
export interface Issue { row: number; field: string; level: "error" | "warning"; code: string; message: string }
export interface PlanRow { row: number; action: Action; code: string; values: RowValues; changes?: { field: string; from: unknown; to: unknown }[]; issues: Issue[]; existingId?: string }
export interface Plan {
  mode: ImportMode;
  rows: PlanRow[];
  summary: { rows: number; create: number; update: number; unchanged: number; skip: number; errors: number; warnings: number };
  /** Hash of everything the apply depends on: rows, mapping, mode and the existing catalogue state it was compared with. A changed catalogue changes it. */
  hash: string;
}

const CODE_RE = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;
const TEXT_MAX = 200;
const FIELD_LABEL: Record<Field, string> = { code: "code", nameEn: "name (English)", nameAr: "name (Arabic)", loincCode: "LOINC", specimenType: "specimen", unit: "unit", price: "price", tatMinutes: "turnaround", section: "section", container: "container", volumeMl: "volume", fastingRequired: "fasting" };

/** Fields that must be mapped before a preview makes sense. */
export function missingMapping(mapping: Mapping, mode: ImportMode): Field[] {
  const miss: Field[] = [];
  if (mapping.code == null) miss.push("code");
  if (mapping.nameEn == null && mapping.nameAr == null) miss.push("nameEn");
  if (mode !== "UPDATE") { if (mapping.price == null) miss.push("price"); if (mapping.specimenType == null) miss.push("specimenType"); }
  return miss;
}

const eq = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

export function buildPlan(input: {
  sheet: Pick<Sheet, "rows" | "rowNos">;
  mapping: Mapping;
  mode: ImportMode;
  existing: Map<string, ExistingTest>;
  /** LOINC codes the platform reference list knows (null when the list is not loaded: no judgement then). */
  knownLoinc: Set<string> | null;
}): Plan {
  const { sheet, mapping, mode, existing } = input;
  const cell = (r: string[], f: Field) => { const i = mapping[f]; return i == null ? "" : (r[i] ?? ""); };
  const rows: PlanRow[] = [];
  const firstRowOfCode = new Map<string, number>();
  const firstRowOfLoinc = new Map<string, number>();
  const sum = { rows: sheet.rows.length, create: 0, update: 0, unchanged: 0, skip: 0, errors: 0, warnings: 0 };

  sheet.rows.forEach((r, idx) => {
    const row = sheet.rowNos[idx]!;
    const issues: Issue[] = [];
    const err = (field: string, code: string, message: string) => issues.push({ row, field, level: "error", code, message });
    const warn = (field: string, code: string, message: string) => issues.push({ row, field, level: "warning", code, message });
    const v: RowValues = {};

    const rawCode = cell(r, "code").toUpperCase();
    if (!rawCode) err("code", "CODE_REQUIRED", "The code is empty");
    else if (!CODE_RE.test(rawCode)) err("code", "CODE_INVALID", "Use letters, digits, dot, dash or underscore (at most 32, start with a letter or digit)");
    else if (rawCode.startsWith("EXAMPLE-")) err("code", "EXAMPLE_ROW", "This is an example row from the template: delete it");
    else {
      v.code = rawCode;
      const first = firstRowOfCode.get(rawCode);
      if (first != null) err("code", "CODE_DUPLICATE", `Same code as row ${first}`); else firstRowOfCode.set(rawCode, row);
    }

    const ex = v.code ? existing.get(v.code) : undefined;
    const replacing = mode === "REPLACE";
    const isNew = !ex || replacing;

    let nameEn = cell(r, "nameEn").slice(0, TEXT_MAX);
    const nameAr = cell(r, "nameAr").slice(0, TEXT_MAX);
    if (nameAr) v.nameAr = nameAr;
    if (nameEn) v.nameEn = nameEn;
    else if (isNew) { if (nameAr) { nameEn = nameAr; v.nameEn = nameAr; warn("nameEn", "NAME_EN_FROM_AR", "No English name: the Arabic name is used for both"); } else err("nameEn", "NAME_REQUIRED", "The test name is empty"); }
    if (cell(r, "nameEn").length > TEXT_MAX || nameAr.length > TEXT_MAX) warn("nameEn", "NAME_TRUNCATED", `Names are cut at ${TEXT_MAX} characters`);

    const loinc = cell(r, "loincCode").trim();
    if (loinc) {
      if (!isValidLoincNum(loinc)) err("loincCode", "LOINC_INVALID", "Not a valid LOINC code (like 2345-7, the check digit must match)");
      else {
        v.loincCode = loinc;
        if (input.knownLoinc && !input.knownLoinc.has(loinc)) warn("loincCode", "LOINC_NOT_IN_LIST", "Valid code, but not in the reference list (kept as the lab's own link)");
        const dupe = firstRowOfLoinc.get(loinc);
        if (dupe != null) warn("loincCode", "LOINC_REPEATED", `Same LOINC code as row ${dupe}`); else firstRowOfLoinc.set(loinc, row);
      }
    }

    const spec = cell(r, "specimenType").slice(0, 100);
    if (spec) v.specimenType = spec; else if (isNew) err("specimenType", "SPECIMEN_REQUIRED", "The specimen is empty");

    const unit = cell(r, "unit");
    if (unit) { if (unit.length > 20) err("unit", "UNIT_TOO_LONG", "The unit is longer than 20 characters"); else v.unit = unit; }

    const rawPrice = cell(r, "price");
    if (rawPrice) {
      const p = parseAmount(rawPrice);
      if (p == null) err("price", "PRICE_INVALID", "The price is not a number");
      else if (p < 0) err("price", "PRICE_NEGATIVE", "The price cannot be negative");
      else if (p > 1_000_000) err("price", "PRICE_TOO_HIGH", "The price is above 1,000,000");
      else { const rounded = Math.round(p * 100) / 100; if (rounded !== p) warn("price", "PRICE_ROUNDED", "The price was rounded to two decimals"); v.price = rounded; }
    } else if (isNew) err("price", "PRICE_REQUIRED", "The price is empty (use 0 for a free test)");

    const rawTat = cell(r, "tatMinutes");
    if (rawTat) { const t = parseTat(rawTat); if (t == null || t < 1 || t > 525_600) err("tatMinutes", "TAT_INVALID", "Turnaround must be minutes (120) or a value like 2h, 90 min, 1d"); else v.tatMinutes = t; }

    const rawSec = cell(r, "section");
    if (rawSec) { const s = parseSection(rawSec); if (!s) err("section", "SECTION_INVALID", `Unknown section (use ${SECTIONS.join(", ")})`); else v.section = s; }

    const container = cell(r, "container").slice(0, 100);
    if (container) v.container = container;
    const rawVol = cell(r, "volumeMl");
    if (rawVol) { const n = parseAmount(rawVol); if (n == null || n <= 0 || n > 9999) err("volumeMl", "VOLUME_INVALID", "The volume must be a positive number of mL"); else v.volumeMl = n; }
    const rawFast = cell(r, "fastingRequired");
    if (rawFast) { const b = parseBool(rawFast); if (b == null) err("fastingRequired", "FASTING_INVALID", "Use yes or no"); else v.fastingRequired = b; }

    let action: Action;
    let changes: PlanRow["changes"];
    if (issues.some((i) => i.level === "error")) action = "ERROR";
    else if (replacing) action = "CREATE";
    else if (!ex) action = "CREATE";
    else if (mode === "ADD_ONLY") { action = "SKIP"; warn("code", "EXISTS_SKIPPED", "Already in your catalogue: left as it is"); }
    else {
      changes = [];
      const diff = (f: Field, from: unknown, to: unknown) => { if (to !== undefined && !eq(from, to)) changes!.push({ field: f, from: from ?? null, to }); };
      diff("nameEn", ex.nameEn, v.nameEn); diff("nameAr", ex.nameAr, v.nameAr); diff("specimenType", ex.specimenType, v.specimenType); diff("container", ex.container, v.container);
      diff("volumeMl", ex.volumeMl, v.volumeMl); diff("fastingRequired", ex.fastingRequired, v.fastingRequired); diff("tatMinutes", ex.tatMinutes, v.tatMinutes);
      diff("price", ex.price, v.price); diff("section", ex.section, v.section); diff("loincCode", ex.loincCode, v.loincCode);
      if (v.unit !== undefined) {
        if (ex.analyteCount === 1) diff("unit", ex.singleAnalyteUnit, v.unit);
        else if (!eq(ex.singleAnalyteUnit, v.unit)) warn("unit", "UNIT_NOT_APPLIED", "The test has several result fields: set their units in the catalogue");
      }
      if (v.loincCode && ex.referenceItemId && !eq(ex.loincCode, v.loincCode)) { err("loincCode", "LOINC_LOCKED", "This test was adopted from the reference list: its LOINC code cannot be changed"); action = "ERROR"; changes = undefined; }
      else action = changes.length ? "UPDATE" : "UNCHANGED";
    }
    const errorsHere = issues.filter((i) => i.level === "error").length;
    if (errorsHere) action = "ERROR";
    sum.errors += errorsHere ? 1 : 0;
    sum.warnings += issues.filter((i) => i.level === "warning").length;
    if (action === "CREATE") sum.create++; else if (action === "UPDATE") sum.update++; else if (action === "UNCHANGED") sum.unchanged++; else if (action === "SKIP") sum.skip++;
    rows.push({ row, action, code: v.code ?? "", values: v, ...(changes ? { changes } : {}), issues, ...(ex && !replacing ? { existingId: ex.id } : {}) });
  });

  const stateKey = [...existing.values()].sort((a, b) => a.code.localeCompare(b.code)).map((e) => `${e.code}|${e.nameEn}|${e.price}|${e.specimenType}|${e.loincCode ?? ""}|${e.tatMinutes ?? ""}|${e.singleAnalyteUnit ?? ""}`).join("\n");
  const hash = createHash("sha256").update(JSON.stringify({ mode, mapping: FIELDS.map((f) => mapping[f] ?? null), rows: rows.map((x) => [x.row, x.action, x.values, x.existingId ?? null]), stateKey })).digest("hex");
  return { mode, rows, summary: sum, hash };
}

export { FIELD_LABEL };
