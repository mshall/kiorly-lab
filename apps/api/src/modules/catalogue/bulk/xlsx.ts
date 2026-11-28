import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped } from "fflate";

/**
 * Minimal, dependency-light .xlsx reader and writer for the catalogue import (first worksheet, cell text only).
 * Reading never evaluates anything: no formulas, macros, external links or images are touched (only the workbook map, shared strings and worksheet XML are unzipped; every other part is skipped),
 * and the unzipped size is capped (zip bomb guard). Writing produces a plain workbook with inline strings (no formulas, so nothing a spreadsheet could execute).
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
const escXml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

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

const colName = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

export interface WriteSheet { name: string; rows: (string | number | null)[][]; widths?: number[]; rtl?: boolean }

/** A plain workbook (inline strings, numbers as numbers). Header row is bold and frozen. */
export function writeXlsx(sheets: WriteSheet[]): Uint8Array {
  const sheetXml = (sh: WriteSheet) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      if (v === null || v === "") return "";
      const ref = `${colName(ci)}${ri + 1}`;
      const style = ri === 0 ? ` s="1"` : "";
      return typeof v === "number" && Number.isFinite(v) ? `<c r="${ref}"${style}><v>${v}</v></c>` : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escXml(String(v))}</t></is></c>`;
    }).join("")}</row>`).join("");
    const cols = sh.widths?.length ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${sh.rtl ? ` rightToLeft="1"` : ""}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`;
  };
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${escXml(s.name).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`),
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s)); });
  return zipSync(files, { level: 6 });
}
