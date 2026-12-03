import { ParseError, parseTs, type ParsedGroup, type ParsedMessage, type ParsedObservation } from "./parsers";

/**
 * Lab Device Gateway (lab.device_gateway): parsers for analyzers that only export files, and the optional POCT1-A observation message.
 * Pure functions, no dependencies, fixture-tested. They implement ONE documented generic layout each (see _docs/lab/LAB_DEVICE_ONBOARDING.md); a vendor whose export
 * differs is configured to this layout, or its column names are added here with a fixture. Nothing in this file is evidence that any device works.
 */

const SPECIMEN = ["specimen_id", "specimenid", "sample_id", "sampleid", "sample", "barcode", "sid", "specimen"];
const TEST = ["test_code", "testcode", "test", "assay", "code", "analyte", "observation_id"];
const VALUE = ["value", "result", "result_value"];
const UNIT = ["unit", "units"];
const FLAG = ["flag", "abnormal_flag"];
const WHEN = ["observed_at", "result_time", "datetime", "time"];
const QC_LEVEL = ["qc_level", "control_level"];
const QC_LOT = ["qc_lot", "control_lot"];

const MAX_ROWS = 5000;
const norm = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_");
const pick = (row: Record<string, string>, names: string[]) => { for (const n of names) if (row[n] != null && row[n] !== "") return row[n]; return undefined; };
const numeric = (s: string | undefined): number | undefined => {
  if (s == null) return undefined;
  const t = s.trim().replace(",", ".");
  return t !== "" && /^[+-]?\d*\.?\d+(e[+-]?\d+)?$/i.test(t) ? Number(t) : undefined;
};
const when = (s: string | undefined): Date | undefined => {
  if (!s) return undefined;
  if (/^\d{8,14}$/.test(s.trim())) return parseTs(s);
  const d = new Date(s.trim());
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** Rows (already keyed by normalised column name) into specimen groups; a row with a QC level or a specimen id starting with "QC" is a QC row. */
function group(rows: Record<string, string>[], protocol: ParsedMessage["protocol"], warnings: string[]): ParsedMessage {
  const out: ParsedMessage = { protocol, groups: [], warnings };
  const bySpecimen = new Map<string, ParsedGroup>();
  rows.forEach((r, i) => {
    const sp = (pick(r, SPECIMEN) ?? "").trim();
    const code = (pick(r, TEST) ?? "").trim();
    const raw = pick(r, VALUE);
    if (!code) { warnings.push(`row ${i + 1}: no test code, ignored`); return; }
    if (raw == null || raw.trim() === "") { warnings.push(`row ${i + 1}: no value, ignored`); return; }
    const level = pick(r, QC_LEVEL);
    const isQc = !!level || /^QC/i.test(sp);
    const key = isQc ? `\u0000qc:${level ?? ""}:${pick(r, QC_LOT) ?? ""}` : sp;
    let g = bySpecimen.get(key);
    if (!g) {
      g = { specimenId: isQc ? "" : sp, isQc, observations: [], ...(isQc ? { qc: { level: level || undefined, lot: pick(r, QC_LOT) || undefined } } : {}) };
      if (!isQc && !sp) warnings.push(`row ${i + 1}: no specimen id`);
      bySpecimen.set(key, g);
      out.groups.push(g);
    }
    const n = numeric(raw.replace(/^[<>=]+/, ""));
    const o: ParsedObservation = { testCode: code.slice(0, 40), value: n, valueText: n === undefined ? raw.trim().slice(0, 2000) : undefined, unit: pick(r, UNIT)?.trim() || undefined, abnormalFlag: pick(r, FLAG) || undefined, observedAt: when(pick(r, WHEN)) };
    g.observations.push(o);
  });
  if (!out.groups.length) throw new ParseError(`${protocol}: no result rows`);
  return out;
}

/** CSV split for one line with double-quote escaping ("" inside quotes). */
function splitCsv(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ""; }
    else cur += c;
  }
  if (q) throw new ParseError("CSV: unterminated quote");
  out.push(cur);
  return out;
}

/** Generic CSV: a header row naming the columns (aliases above), delimiter `,` `;` or tab detected from the header, one observation per row. */
export function parseResultCsv(raw: string): ParsedMessage {
  const lines = raw.replace(/^﻿/, "").split(/\r\n|\r|\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) throw new ParseError("CSV: a header row and at least one data row are required");
  if (lines.length - 1 > MAX_ROWS) throw new ParseError(`CSV: more than ${MAX_ROWS} rows`);
  const head = lines[0]!;
  const d = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0]!;
  const cols = splitCsv(head, d).map(norm);
  if (!cols.some((c) => TEST.includes(c)) || !cols.some((c) => VALUE.includes(c))) throw new ParseError("CSV: header must name a test code column and a value column");
  const warnings: string[] = [];
  const rows = lines.slice(1).map((l, i) => {
    const v = splitCsv(l, d);
    if (v.length !== cols.length) warnings.push(`row ${i + 1}: ${v.length} fields, header has ${cols.length}`);
    return Object.fromEntries(cols.map((c, j) => [c, (v[j] ?? "").trim()]));
  });
  return group(rows, "FILE_CSV", warnings);
}

const XML_FORBIDDEN = /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i;
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
const attrs = (tag: string): Record<string, string> => Object.fromEntries([...tag.matchAll(/([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)].map((m) => [m[1]!, unxml(m[3] ?? m[4] ?? "")]));
function guardXml(raw: string, what: string) {
  if (XML_FORBIDDEN.test(raw)) throw new ParseError(`${what}: DOCTYPE, ENTITY and stylesheet declarations are refused`);
  if (raw.length > 5_000_000) throw new ParseError(`${what}: too large`);
}

/** Generic XML: `<result .../>` or `<observation>` elements, fields as attributes or as child elements with the same names as the CSV columns. */
export function parseResultXml(raw: string): ParsedMessage {
  guardXml(raw, "XML");
  const rows: Record<string, string>[] = [];
  for (const m of raw.matchAll(/<(result|observation)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/gi)) {
    const row: Record<string, string> = {};
    for (const [k, v] of Object.entries(attrs(m[2] ?? ""))) row[norm(k)] = v;
    for (const c of (m[4] ?? "").matchAll(/<([A-Za-z_][\w.-]*)\b[^>]*>([^<]*)<\/\1>/g)) row[norm(c[1]!)] = unxml(c[2]!.trim());
    rows.push(row);
    if (rows.length > MAX_ROWS) throw new ParseError(`XML: more than ${MAX_ROWS} results`);
  }
  if (!rows.length) throw new ParseError("XML: no <result> or <observation> elements");
  return group(rows, "FILE_XML", []);
}

/**
 * POCT1-A observation message (OBS.R01, CLSI POCT1-A2 device messaging layer), the subset a device sends for a patient or QC result:
 * `SVC` (service: role, observation time), `SPC.specimen_id` or `SVC.sample_id` (the specimen barcode), `PT` (patient), `OBS.observation_id V=`, `OBS.value V= U=`,
 * `OBS.normal_lo-hi_limit` ignored (the Lab's own reference intervals apply), `SVC.role V="CTRL"` or `CTC` blocks are QC. Patient ids are not used to match.
 */
export function parsePoct1a(raw: string): ParsedMessage {
  guardXml(raw, "POCT1-A");
  if (!/<OBS\.R01\b/.test(raw)) throw new ParseError("POCT1-A: expected an OBS.R01 message");
  const out: ParsedMessage = { protocol: "POCT1A", groups: [], warnings: [] };
  const msgId = /<HDR\.control_id\s+V="([^"]*)"/.exec(raw)?.[1];
  if (msgId) out.messageId = msgId;
  for (const svc of raw.matchAll(/<SVC\b[^>]*>([\s\S]*?)<\/SVC>/g)) {
    const body = svc[1]!;
    const role = /<SVC\.role\s+V="([^"]*)"/.exec(body)?.[1] ?? "OBS";
    const isQc = role === "CTRL" || /<CTC\b/.test(body);
    const specimen = /<SPC\.specimen_id\s+V="([^"]*)"/.exec(body)?.[1] ?? /<SVC\.sample_id\s+V="([^"]*)"/.exec(body)?.[1] ?? "";
    const at = /<SVC\.observation_dttm\s+V="([^"]*)"/.exec(body)?.[1];
    const g: ParsedGroup = { specimenId: isQc ? "" : unxml(specimen), isQc, observations: [], ...(isQc ? { qc: { level: /<CTC\.lot_number\s+V="([^"]*)"/.exec(body) ? undefined : undefined, lot: /<CTC\.lot_number\s+V="([^"]*)"/.exec(body)?.[1] } } : {}) };
    if (!isQc && !specimen) out.warnings.push("POCT1-A: observation without SPC.specimen_id (matched by a person)");
    for (const ob of body.matchAll(/<OBS\b[^>]*>([\s\S]*?)<\/OBS>/g)) {
      const code = /<OBS\.observation_id\s+V="([^"]*)"/.exec(ob[1]!)?.[1];
      const v = /<OBS\.value\s+([^>]*?)\/?>/.exec(ob[1]!);
      if (!code || !v) { out.warnings.push("POCT1-A: OBS without observation_id or value ignored"); continue; }
      const a = attrs(v[1]!);
      const n = numeric((a.V ?? "").replace(/^[<>=]+/, ""));
      g.observations.push({ testCode: unxml(code).slice(0, 40), value: n, valueText: n === undefined ? (a.V ?? "").slice(0, 2000) : undefined, unit: a.U || undefined, observedAt: when(at) });
    }
    if (g.observations.length) out.groups.push(g);
  }
  if (!out.groups.length) throw new ParseError("POCT1-A: no observations");
  return out;
}

/** POCT1-A acknowledgement (ACK.R01) for a received message: AA accepted, AE error. */
export function buildPoctAck(original: string, ok: boolean): string {
  const id = /<HDR\.control_id\s+V="([^"]*)"/.exec(original)?.[1] ?? "";
  return `<ACK.R01><HDR><HDR.message_type V="ACK.R01"/><HDR.control_id V="ack-${id.replace(/[^\w.-]/g, "")}"/><HDR.version_id V="POCT1"/></HDR><ACK><ACK.type_cd V="${ok ? "AA" : "AE"}"/><ACK.ack_control_id V="${id.replace(/[^\w.-]/g, "")}"/></ACK></ACK.R01>`;
}
