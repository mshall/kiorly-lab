import { xlsxWriter } from "@kiorex/engines";
import { strFromU8, unzipSync, type Unzipped } from "fflate";

/**
 * Minimal, dependency-light .xlsx reader and writer for the catalogue import (first worksheet, cell text only).
 * Reading never evaluates anything: no formulas, macros, external links or images are touched (only the workbook map, shared strings and worksheet XML are unzipped; every other part is skipped),
 * and the unzipped size is capped (zip bomb guard). Writing goes through the shared @kiorex/engines xlsxWriter (inline strings, no formulas).
 */
export class XlsxError extends Error {
  constructor(public readonly code: "XLSX_INVALID" | "XLSX_TOO_LARGE" | "XLSX_NO_SHEET", message: string) { super(message); }
}

const MAX_PART_BYTES = 25_000_000;
const WANTED = /^(xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml)$/;

const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_m, e: string) => {
    if (e === "lt") return "<"; if (e === "gt") return ">"; if (e === "amp") return "&"; if (e === "quot") return '"'; if (e === "apos") return "'";
    const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
  });

/** Text of every <t> inside a fragment (rich text runs are joined; phonetic runs <rPh> are dropped). */
function textOf(fragment: string): string {
  const cleaned = fragment.replace(/<rPh[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of cleaned.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g)) out += decodeXml(m[1] ?? "");
  return out;
}

const colIndex = (ref: string): number => {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Spreadsheets store 0.1+0.2 as 0.30000000000000004: show what a person typed (15 significant digits). */
const plainNumber = (v: string): string => {
  if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(v)) return v;
  const n = Number(v);
  return Number.isFinite(n) ? String(parseFloat(n.toPrecision(15))) : v;
};

export interface ReadSheet { sheetName: string; rows: string[][]; truncated: boolean }

export function readXlsx(buf: Uint8Array, opts: { maxRows?: number; maxCols?: number } = {}): ReadSheet {
  const maxRows = opts.maxRows ?? 20_000, maxCols = opts.maxCols ?? 200;
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new XlsxError("XLSX_INVALID", "not an .xlsx file (zip signature missing)");
  let zip: Unzipped;
  let tooLarge = false;
  try { zip = unzipSync(buf, { filter: (f) => { if (!WANTED.test(f.name)) return false; if (f.originalSize > MAX_PART_BYTES) { tooLarge = true; return false; } return true; } }); } catch {
    throw new XlsxError("XLSX_INVALID", "the file could not be opened as a workbook");
  }
  if (tooLarge) throw new XlsxError("XLSX_TOO_LARGE", "a worksheet inside the file is too large");
  const part = (n: string) => (zip[n] ? strFromU8(zip[n]!) : undefined);
  const wb = part("xl/workbook.xml");
  if (!wb) throw new XlsxError("XLSX_INVALID", "not an .xlsx workbook (xl/workbook.xml missing)");
  const rels = part("xl/_rels/workbook.xml.rels") ?? "";
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => ({ name: decodeXml(/\bname="([^"]*)"/.exec(m[1]!)?.[1] ?? "Sheet"), rid: /\br:id="([^"]*)"/.exec(m[1]!)?.[1] ?? "", state: /\bstate="([^"]*)"/.exec(m[1]!)?.[1] }));
  const relTarget = (rid: string) => {
    for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      if (new RegExp(`\\bId="${rid}"`).test(m[1]!)) { const t = /\bTarget="([^"]*)"/.exec(m[1]!)?.[1]; if (t) return t.startsWith("/") ? t.slice(1) : `xl/${t}`; }
    }
    return undefined;
  };
  const first = sheets.find((s) => s.state !== "hidden" && s.state !== "veryHidden") ?? sheets[0];
  const target = first ? relTarget(first.rid) : undefined;
  const sheetXml = (target && part(target)) ?? part(Object.keys(zip).filter((k) => k.startsWith("xl/worksheets/")).sort()[0] ?? "");
  if (!sheetXml) throw new XlsxError("XLSX_NO_SHEET", "the workbook has no readable worksheet");

  const shared: string[] = [];
  const sst = part("xl/sharedStrings.xml");
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) shared.push(textOf(m[1] ?? ""));

  const rows: string[][] = [];
  let truncated = false;
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let auto = 0;
  for (const rm of sheetXml.matchAll(rowRe)) {
    const rAttr = /\br="(\d+)"/.exec(rm[1] ?? "")?.[1];
    const rowNo = rAttr ? Number(rAttr) - 1 : auto;
    auto = rowNo + 1;
    if (rowNo >= maxRows) { truncated = true; break; }
    const cells: string[] = [];
    let ci = 0;
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1] ?? "";
      const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
      const idx = ref ? colIndex(ref) : ci;
      ci = idx + 1;
      if (idx >= maxCols) continue;
      const type = /\bt="([^"]*)"/.exec(attrs)?.[1];
      const body = cm[2] ?? "";
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = "";
      if (type === "s") text = shared[Number(v)] ?? "";
      else if (type === "inlineStr") text = textOf(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (type === "str") text = decodeXml(v ?? "");
      else if (type === "b") text = v === "1" ? "true" : "false";
      else if (type === "e") text = "";
      else if (v !== undefined) text = plainNumber(decodeXml(v));
      while (cells.length < idx) cells.push("");
      cells[idx] = text;
    }
    while (rows.length < rowNo) rows.push([]);
    rows[rowNo] = cells;
  }
  return { sheetName: first?.name ?? "Sheet1", rows: rows.filter((r) => r.some((c) => c.trim() !== "")), truncated };
}

export interface WriteSheet { name: string; rows: (string | number | null)[][]; widths?: number[]; rtl?: boolean }

/**
 * A plain workbook on the shared @kiorex/engines xlsxWriter (inline strings, numbers as numbers, no formulas): the first row is the bold, frozen header;
 * a row longer than the header gets blank header cells; no auto-filter (as before). Parity with the former Lab writer: xlsx-parity.node.test.ts.
 */
export function writeXlsx(sheets: WriteSheet[]): Uint8Array {
  return xlsxWriter.xlsxWorkbook(sheets.map((sh) => {
    const [head = [], ...body] = sh.rows;
    const ncol = Math.max(1, head.length, ...body.map((r) => r.length));
    const columns = Array.from({ length: ncol }, (_v, i) => ({ header: head[i] == null ? "" : String(head[i]), ...(sh.widths?.[i] !== undefined ? { width: sh.widths[i] } : {}) }));
    // a non-finite number was written as its text before; keep that (the engine refuses it as a number)
    const rows = body.map((r) => r.map((v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v)));
    return { name: sh.name, columns, rows, rightToLeft: !!sh.rtl, freezeHeader: true, autoFilter: false };
  }));
}
