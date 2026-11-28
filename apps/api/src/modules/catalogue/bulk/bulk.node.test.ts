import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { buildPlan, decodeText, detectDelimiter, detectMapping, ImportFileError, LIMITS, missingMapping, parseAmount, parseBool, parseSection, parseTat, readSheet, sanitiseMapping, type ExistingTest } from "./import-core";
import { readXlsx, writeXlsx, XlsxError } from "./xlsx";

const bytes = (s: string) => new TextEncoder().encode(s);
const ex = (o: Partial<ExistingTest> & { code: string }): ExistingTest => ({ id: `id-${o.code}`, nameEn: "Old", nameAr: null, specimenType: "Serum", container: null, volumeMl: null, fastingRequired: false, tatMinutes: 60, price: 10, section: "GENERAL", loincCode: null, referenceItemId: null, analyteCount: 1, singleAnalyteUnit: "mg/dL", ...o });
const sheetOf = (headers: string[], rows: string[][]) => ({ headers, rows, rowNos: rows.map((_r, i) => i + 2) });
const full = detectMapping(["code", "name_en", "name_ar", "loinc", "specimen", "unit", "price", "turnaround_minutes"]).mapping;

describe("catalogue import: file decoding", () => {
  it("UTF-8 with and without BOM, UTF-16, and Windows-1256 Arabic from older Excel", () => {
    assert.deepEqual(decodeText(bytes("code,اسم")), { text: "code,اسم", encoding: "utf-8" });
    assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes("a,ب")])).text, "a,ب");
    const u16 = new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x2c, 0x00, 0x28, 0x06]);
    assert.deepEqual(decodeText(u16), { text: "a,ب", encoding: "utf-16le" });
    const cp = decodeText(new Uint8Array([0xc7, 0xd3, 0xe3, 0x2c, 0x31]));
    assert.equal(cp.encoding, "windows-1256"); assert.equal(cp.text, "اسم,1");
  });
  it("detects comma, semicolon and tab delimiters outside quotes", () => {
    assert.equal(detectDelimiter("code;name;price\n"), ";");
    assert.equal(detectDelimiter('code\t"a,b,c"\tprice'), "\t");
    assert.equal(detectDelimiter("code,name"), ",");
  });
  it("reads a semicolon CSV with Arabic and quotes; rows are numbered from the header", () => {
    const s = readSheet("t.csv", bytes('code;name_en;name_ar;price\nA1;"Glucose; fasting";جلوكوز;١٢٠٫٥\n'));
    assert.deepEqual(s.headers, ["code", "name_en", "name_ar", "price"]);
    assert.deepEqual(s.rows[0], ["A1", "Glucose; fasting", "جلوكوز", "١٢٠٫٥"]);
    assert.deepEqual(s.rowNos, [2]);
  });
  it("strips control, zero-width and bidi marks and normalises to NFC", () => {
    const s = readSheet("t.csv", bytes("code,name\nA‏1,Gl\u0000u‮cose\n"));
    assert.deepEqual(s.rows[0], ["A1", "Glucose"]);
  });
  it("refuses empty, oversized, old .xls, unknown types and too many rows", () => {
    assert.throws(() => readSheet("a.csv", new Uint8Array()), (e: unknown) => e instanceof ImportFileError && e.code === "FILE_EMPTY");
    assert.throws(() => readSheet("a.csv", new Uint8Array(LIMITS.maxFileBytes + 1)), (e: unknown) => e instanceof ImportFileError && e.code === "FILE_TOO_LARGE");
    assert.throws(() => readSheet("a.xls", bytes("x")), (e: unknown) => e instanceof ImportFileError && e.code === "FILE_TYPE_UNSUPPORTED");
    assert.throws(() => readSheet("a.pdf", bytes("x")), (e: unknown) => e instanceof ImportFileError && e.code === "FILE_TYPE_UNSUPPORTED");
    const many = `code\n${Array.from({ length: LIMITS.maxRows + 1 }, (_v, i) => `C${i}`).join("\n")}\n`;
    assert.throws(() => readSheet("a.csv", bytes(many)), (e: unknown) => e instanceof ImportFileError && e.code === "TOO_MANY_ROWS");
    assert.throws(() => readSheet("a.xlsx", bytes("code,name")), (e: unknown) => e instanceof ImportFileError && e.code === "XLSX_INVALID");
  });
});

describe("catalogue import: xlsx", () => {
  it("round trips text, Arabic, XML characters and numbers", () => {
    const out = writeXlsx([{ name: "Tests", rows: [["code", "name", "price"], ["A&B", "<Glucose> \"x\"", 12.5], ["Ø", "اختبار", ""]] }, { name: "Notes", rows: [["n"]] }]);
    const r = readXlsx(out);
    assert.equal(r.sheetName, "Tests");
    assert.deepEqual(r.rows, [["code", "name", "price"], ["A&B", "<Glucose> \"x\"", "12.5"], ["Ø", "اختبار"]]);
  });
  it("reads shared strings, rich text and skips hidden first sheets", () => {
    const wb = `<workbook xmlns:r="r"><sheets><sheet name="Hidden" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>`;
    const rels = `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`;
    const sst = `<sst><si><t>code</t></si><si><r><t>Hb</t></r><r><t> test</t></r></si><si><t>price</t></si></sst>`;
    const s2 = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>2</v></c></row><row r="3"><c r="A3" t="s"><v>1</v></c><c r="C3"><v>0.30000000000000004</v></c></row></sheetData></worksheet>`;
    const z = zipSync({ "xl/workbook.xml": strToU8(wb), "xl/_rels/workbook.xml.rels": strToU8(rels), "xl/sharedStrings.xml": strToU8(sst), "xl/worksheets/sheet1.xml": strToU8("<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>WRONG</t></is></c></row></sheetData></worksheet>"), "xl/worksheets/sheet2.xml": strToU8(s2) });
    const r = readXlsx(z);
    assert.equal(r.sheetName, "Data");
    assert.deepEqual(r.rows, [["code", "", "price"], ["Hb test", "", "0.3"]]);
  });
  it("rejects a non-zip, a zip that is not a workbook, and formulas are never evaluated", () => {
    assert.throws(() => readXlsx(bytes("hello")), XlsxError);
    assert.throws(() => readXlsx(zipSync({ "a.txt": strToU8("x") })), XlsxError);
    const z = zipSync({ "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`), "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`), "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1"><c r="A1" t="str"><f>HYPERLINK("http://x")</f><v></v></c><c r="B1" t="inlineStr"><is><t>b</t></is></c></row></sheetData></worksheet>`) });
    assert.deepEqual(readXlsx(z).rows, [["", "b"]]);
  });
});

describe("catalogue import: column mapping", () => {
  it("auto-detects English and Arabic headers, each column once", () => {
    const en = detectMapping(["Test Code", "Test Name", "Arabic Name", "LOINC", "Sample Type", "Unit", "Price", "TAT"]).mapping;
    assert.deepEqual(en, { nameAr: 2, loincCode: 3, specimenType: 4, tatMinutes: 7, volumeMl: null, fastingRequired: null, code: 0, nameEn: 1, price: 6, unit: 5, section: null, container: null });
    const ar = detectMapping(["الكود", "الاسم بالانجليزي", "الاسم بالعربي", "العينة", "السعر", "الوحدة", "مدة"]).mapping;
    assert.equal(ar.code, 0); assert.equal(ar.nameEn, 1); assert.equal(ar.nameAr, 2); assert.equal(ar.specimenType, 3); assert.equal(ar.price, 4); assert.equal(ar.unit, 5); assert.equal(ar.tatMinutes, 6);
    assert.deepEqual(missingMapping(detectMapping(["foo", "bar"]).mapping, "ADD_ONLY"), ["code", "nameEn", "price", "specimenType"]);
    assert.deepEqual(missingMapping(detectMapping(["code", "name"]).mapping, "UPDATE"), []);
  });
  it("only trusts column indexes inside the file and never one column twice", () => {
    assert.throws(() => sanitiseMapping({ code: 9 }, 3), ImportFileError);
    assert.throws(() => sanitiseMapping({ code: 1, nameEn: 1 }, 3), ImportFileError);
    assert.equal(sanitiseMapping({ code: 0, price: 2 }, 3).price, 2);
  });
});

describe("catalogue import: value parsing", () => {
  it("amounts: Arabic digits, separators, currency text", () => {
    assert.equal(parseAmount("120"), 120); assert.equal(parseAmount("1,200.50"), 1200.5); assert.equal(parseAmount("1.200,50"), 1200.5); assert.equal(parseAmount("١٢٠٫٥"), 120.5);
    assert.equal(parseAmount("EGP 95"), 95); assert.equal(parseAmount("ج.م 95"), 95); assert.equal(parseAmount("12,5"), 12.5); assert.equal(parseAmount("1,200"), 1200); assert.equal(parseAmount("abc"), null); assert.equal(parseAmount("-5"), -5);
  });
  it("turnaround, yes/no and sections", () => {
    assert.equal(parseTat("120"), 120); assert.equal(parseTat("2h"), 120); assert.equal(parseTat("1 day"), 1440); assert.equal(parseTat("90 min"), 90); assert.equal(parseTat("soon"), null);
    assert.equal(parseBool("Yes"), true); assert.equal(parseBool("لا"), false); assert.equal(parseBool("maybe"), null);
    assert.equal(parseSection("chemistry"), "CHEMISTRY"); assert.equal(parseSection("Clinical Chemistry"), "CHEMISTRY"); assert.equal(parseSection("كيمياء"), "CHEMISTRY"); assert.equal(parseSection("zzz"), null);
  });
});

describe("catalogue import: plan", () => {
  const plan = (rows: string[][], mode: "ADD_ONLY" | "UPDATE" | "REPLACE", existing: ExistingTest[] = [], knownLoinc: Set<string> | null = null) =>
    buildPlan({ sheet: sheetOf(["code", "name_en", "name_ar", "loinc", "specimen", "unit", "price", "turnaround_minutes"], rows), mapping: full, mode, existing: new Map(existing.map((e) => [e.code, e])), knownLoinc });

  it("add only: new rows are created, existing codes are left alone (never overwritten)", () => {
    const p = plan([["A1", "New", "", "", "Serum", "mg/dL", "10", "60"], ["B1", "Changed", "", "", "Serum", "", "99", ""]], "ADD_ONLY", [ex({ code: "B1" })]);
    assert.deepEqual(p.rows.map((r) => r.action), ["CREATE", "SKIP"]); assert.equal(p.summary.create, 1); assert.equal(p.summary.skip, 1); assert.equal(p.summary.errors, 0);
  });
  it("update by code: diffs only what changed, empty cells keep the current value, unchanged rows are reported", () => {
    const p = plan([["B1", "Renamed", "", "", "", "", "12", ""], ["C1", "Old", "", "", "", "", "10", ""], ["N1", "Brand new", "", "", "Serum", "", "5", ""]], "UPDATE", [ex({ code: "B1" }), ex({ code: "C1", price: 10 })]);
    assert.deepEqual(p.rows.map((r) => r.action), ["UPDATE", "UNCHANGED", "CREATE"]);
    assert.deepEqual(p.rows[0]!.changes, [{ field: "nameEn", from: "Old", to: "Renamed" }, { field: "price", from: 10, to: 12 }]);
  });
  it("validation: per row errors with the row number and field", () => {
    const p = plan([["", "x", "", "", "Serum", "", "1", ""], ["A 1", "x", "", "", "Serum", "", "1", ""], ["D1", "", "", "", "Serum", "", "1", ""], ["D2", "x", "", "1234-1", "Serum", "", "1", ""], ["D3", "x", "", "", "", "", "-1", ""], ["D4", "x", "", "", "Serum", "", "abc", ""], ["D5", "x", "", "", "Serum", "", "1", "soon"], ["EXAMPLE-1", "x", "", "", "Serum", "", "0", ""], ["D1", "dup", "", "", "Serum", "", "1", ""]], "ADD_ONLY");
    const codes = p.rows.map((r) => r.issues.filter((i) => i.level === "error").map((i) => i.code));
    assert.deepEqual(codes, [["CODE_REQUIRED"], ["CODE_INVALID"], ["NAME_REQUIRED"], ["LOINC_INVALID"], ["SPECIMEN_REQUIRED", "PRICE_NEGATIVE"], ["PRICE_INVALID"], ["TAT_INVALID"], ["EXAMPLE_ROW"], ["CODE_DUPLICATE"]]);
    assert.equal(p.summary.errors, 9); assert.equal(p.rows[8]!.issues[0]!.row, 10);
  });
  it("Arabic only name is used for both, a valid LOINC is kept, an unknown one is a warning only, a locked LOINC cannot change", () => {
    const p = plan([["A1", "", "جلوكوز", "2345-7", "Serum", "", "1", ""], ["L1", "n", "", "2345-7", "", "", "", ""]], "UPDATE", [ex({ code: "L1", loincCode: "718-7", referenceItemId: "718-7" })], new Set(["718-7"]));
    assert.equal(p.rows[0]!.values.nameEn, "جلوكوز"); assert.deepEqual(p.rows[0]!.issues.map((i) => i.code).sort(), ["LOINC_NOT_IN_LIST", "NAME_EN_FROM_AR"]); assert.equal(p.rows[0]!.action, "CREATE");
    assert.equal(p.rows[1]!.action, "ERROR"); assert.ok(p.rows[1]!.issues.some((i) => i.code === "LOINC_LOCKED"));
  });
  it("replace creates every row and ignores the current catalogue", () => {
    const p = plan([["B1", "n", "", "", "Serum", "", "1", ""]], "REPLACE", [ex({ code: "B1" })]);
    assert.equal(p.rows[0]!.action, "CREATE"); assert.equal(p.rows[0]!.existingId, undefined);
  });
  it("the plan hash changes when the rows, the mode or the lab's current catalogue change (stale preview detection)", () => {
    const rows = [["A1", "n", "", "", "Serum", "", "1", ""]];
    const a = plan(rows, "UPDATE", [ex({ code: "Z", price: 1 })]).hash;
    assert.equal(plan(rows, "UPDATE", [ex({ code: "Z", price: 1 })]).hash, a);
    assert.notEqual(plan(rows, "UPDATE", [ex({ code: "Z", price: 2 })]).hash, a);
    assert.notEqual(plan(rows, "ADD_ONLY", [ex({ code: "Z", price: 1 })]).hash, a);
    assert.notEqual(plan([["A1", "n", "", "", "Serum", "", "2", ""]], "UPDATE", [ex({ code: "Z", price: 1 })]).hash, a);
  });
  it("is idempotent: planning the same file against the catalogue it produced changes nothing", () => {
    const rows = [["A1", "n", "", "", "Serum", "mg/dL", "1", "60"]];
    const created = ex({ code: "A1", nameEn: "n", specimenType: "Serum", price: 1, tatMinutes: 60, singleAnalyteUnit: "mg/dL" });
    const p = plan(rows, "UPDATE", [created]);
    assert.equal(p.rows[0]!.action, "UNCHANGED"); assert.equal(plan(rows, "ADD_ONLY", [created]).rows[0]!.action, "SKIP");
  });
});
