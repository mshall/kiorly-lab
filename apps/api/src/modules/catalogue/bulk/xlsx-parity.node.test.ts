import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { EXAMPLE_ROWS, NOTES, TEMPLATE_HEADER } from "./catalogue-bulk.service";
import { readXlsx, writeXlsx, type WriteSheet } from "./xlsx";

/**
 * Shared-first (engines xlsxWriter): the catalogue workbook writer moved from the Lab's own XML/ZIP code to @kiorly/engines xlsxWorkbook. The bytes differ
 * by design (the engine's style sheet, stored ZIP entries, document properties), so parity is on what a spreadsheet and the Lab's own importer see: per
 * sheet, the cells read back are identical, and so are sheet names and order, right-to-left, the frozen bold header row and the column widths.
 * `legacyWriteXlsx` below is the Lab writer as it was before the move (frozen copy, test only).
 */
const escXml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colName = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

interface LegacySheet { name: string; rows: (string | number | null)[][]; widths?: number[]; rtl?: boolean }

/** A plain workbook (inline strings, numbers as numbers). Header row is bold and frozen. */
function legacyWriteXlsx(sheets: LegacySheet[]): Uint8Array {
  const sheetXml = (sh: LegacySheet) => {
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


/** Every sheet of a workbook as the Lab importer reads it (readXlsx reads the first sheet, so each sheet is re-packed alone), plus its layout facts. */
function sheetsOf(buf: Uint8Array) {
  const z = unzipSync(buf);
  const wb = strFromU8(z["xl/workbook.xml"]!);
  const names = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"/g)].map((m) => m[1]!);
  const styles = z["xl/styles.xml"]!;
  return names.map((name, i) => {
    const xml = strFromU8(z[`xl/worksheets/sheet${i + 1}.xml`]!);
    const alone = zipSync({
      "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`),
      "xl/worksheets/sheet1.xml": z[`xl/worksheets/sheet${i + 1}.xml`]!, "xl/styles.xml": styles,
    });
    const headerStyles = [...(/<row r="1">([\s\S]*?)<\/row>/.exec(xml)?.[1] ?? "").matchAll(/<c\b[^>]*\bs="(\d+)"/g)].map((m) => m[1]!);
    const cellXfs = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(strFromU8(styles))?.[1] ?? "").matchAll(/<xf\b([^>]*)\/?>/g)].map((m) => /fontId="(\d+)"/.exec(m[1]!)?.[1]);
    const fonts = [...(/<fonts[^>]*>([\s\S]*?)<\/fonts>/.exec(strFromU8(styles))?.[1] ?? "").matchAll(/<font>([\s\S]*?)<\/font>/g)].map((m) => m[1]!.includes("<b/>"));
    return {
      // trailing blank cells are not content: the engine writes a blank header cell over a column only a longer data row uses, the old writer wrote none
      name, rows: readXlsx(alone).rows.map((r) => { const c = [...r]; while (c.length && c[c.length - 1] === "") c.pop(); return c; }),
      rtl: /rightToLeft="1"/.test(xml), frozen: /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/.test(xml),
      headerBold: headerStyles.length > 0 && headerStyles.every((s) => fonts[Number(cellXfs[Number(s)])] === true),
      widths: [...xml.matchAll(/<col min="(\d+)" max="\d+" width="([\d.]+)"/g)].map((m) => Number(m[2])),
      numbers: [...xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*><v>([^<]*)<\/v><\/c>/g)].map((m) => `${m[1]}=${m[2]}`),
    };
  });
}

const CASES: Array<[string, WriteSheet[]]> = [
  ["catalogue template (two sheets, widths)", [{ name: "Tests", rows: [TEMPLATE_HEADER, ...EXAMPLE_ROWS], widths: [14, 36, 30, 12, 14, 10, 10, 20, 16, 14, 11, 9] }, { name: "Notes", rows: NOTES, widths: [30, 16, 100] }]],
  ["markup, Arabic, control characters, empty cells and numbers", [{ name: "Tests", rows: [["code", "name", "price", "note"], ["A&B", "<Glucose> \"x\" 'y'", 12.5, null], ["Ø", "اختبار", "", "tab\there\u0001bell"], ["N0", "zero", 0, -3.25], ["", null, 1e21, "x"]], widths: [10, 30, 8, 20] }]],
  ["right-to-left sheet, header with gaps, a row longer than the header", [{ name: "تقرير", rows: [["الرمز", null, "السعر"], ["G1", "سكر", 15, "extra"], ["G2"]], rtl: true }]],
  ["header only", [{ name: "Empty", rows: [["a", "b"]], widths: [12, 12] }]],
];

describe("catalogue workbook on engines xlsxWriter: parity with the former Lab writer", () => {
  for (const [label, sheets] of CASES) it(label, () => {
    const before = sheetsOf(legacyWriteXlsx(sheets as LegacySheet[]));
    const after = sheetsOf(writeXlsx(sheets));
    assert.deepEqual(after.map((s) => ({ ...s, widths: sheets.find((x) => x.name === s.name)?.widths ? s.widths : [] })), before);
  });
  it("the output is a real workbook the Lab importer opens (first sheet, cell text)", () => {
    const r = readXlsx(writeXlsx(CASES[0]![1]));
    assert.equal(r.sheetName, "Tests"); assert.deepEqual(r.rows[0], TEMPLATE_HEADER);
  });
});
