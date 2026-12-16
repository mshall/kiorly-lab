import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import PDFDocument from "pdfkit";
import { isLatinDrawable, latinSafe } from "./pdf-latin";
import { renderTablePdf } from "./table-pdf";
import { Typesetter } from "../modules/release/report-pdf";

const legacy = (s: string) => s.replace(/[^\x20-\x7e]/g, "?");
const FR_ES = "é è ê à ç œ ù ñ ¿ ¡ « » ’ Œ € É";

/** Concatenated bytes of every hex string drawn in the PDF content streams (pdfkit writes standard-font text as <hex>). */
function drawnBytes(pdf: Buffer): Buffer {
  const out: number[] = [];
  const src = pdf.toString("latin1");
  for (const m of src.matchAll(/stream\r?\n/g)) {
    const start = m.index! + m[0].length;
    const end = src.indexOf("endstream", start);
    let body: string;
    try { body = inflateSync(pdf.subarray(start, end)).toString("latin1"); } catch { body = src.slice(start, end); }
    for (const h of body.matchAll(/<([0-9a-fA-F]+)>/g)) for (let k = 0; k + 1 < h[1]!.length; k += 2) out.push(parseInt(h[1]!.slice(k, k + 2), 16));
  }
  return Buffer.from(out);
}

describe("latinSafe (W1-ENG-1 Windows-1252 for server PDFs)", () => {
  it("keeps French and Spanish accents instead of '?'", () => {
    assert.equal(latinSafe(FR_ES), FR_ES);
    assert.equal(latinSafe("Señor ¿Qué? ¡Sí! « Hôpital » l’été œuvre"), "Señor ¿Qué? ¡Sí! « Hôpital » l’été œuvre");
  });
  it("maps U+202F and other space-likes to a plain space, keeps NBSP, drops bidi marks", () => {
    assert.equal(latinSafe("12 345 678  x"), "12 345 678  x");
    assert.equal(latinSafe("10 mg"), "10 mg");
    assert.equal(latinSafe("⁦A-12⁩ ‏"), "A-12 ");
    assert.equal(latinSafe("a‑b−c"), "a-b-c");
  });
  it("still shows '?' for glyphs outside Windows-1252 (Arabic, CJK, emoji, C1 controls)", () => {
    assert.equal(latinSafe("abال"), "ab??");
    assert.equal(latinSafe("中"), "?");
    assert.equal(latinSafe("\u{1f600}"), "?");
    assert.equal(latinSafe("\u0081\u007f\n"), "???");
    assert.equal(isLatinDrawable(FR_ES), true);
    assert.equal(isLatinDrawable("xا"), false);
  });
  it("is byte-identical to the legacy filter for ASCII, Arabic and CJK input (ar/en output unchanged, pinned by hash)", () => {
    const corpus = [
      "Complete Blood Count", "Invoice INV-2026-0001 / 1,234.50 EGP", "Patient: Ahmed", "a\tb\nc", "\x00\x1f~", "عميل اختبار", "فحص الدم الكامل", "中文测试", "Page 1 of 3",
    ];
    for (const s of corpus) assert.equal(latinSafe(s), legacy(s), s);
    const h = createHash("sha256").update(corpus.map(latinSafe).join("\n")).digest("hex");
    assert.equal(h, createHash("sha256").update(corpus.map(legacy).join("\n")).digest("hex"));
  });
});

describe("PDF builders draw accents as Windows-1252 bytes", () => {
  it("table PDF contains the WinAnsi bytes for fr/es text and no '?' replacement", async () => {
    const pdf = await renderTablePdf({
      title: "Rapport d’analyses œ", subtitle: "Señor ¿Qué? ¡Sí!",
      columns: [{ key: "a", label: "Désignation" }, { key: "b", label: "Montant €", align: "right" }],
      rows: [{ a: "Hôpital « Général »", b: "1 234,50 €" }],
      footer: "Généré par Kiorly Lab",
    });
    const bytes = drawnBytes(pdf).toString("latin1");
    for (const needle of ["Désignation", "\u0092", "\u009c", "¿", "¡", "«", "»", "\u0080"]) assert.ok(bytes.includes(needle), JSON.stringify(needle));
    assert.ok(bytes.includes("1 234,50 \u0080"), "U+202F drawn as space, NBSP and euro kept");
    assert.ok(!bytes.includes("D?signation") && !bytes.includes("H?pital"));
  });
  it("report Typesetter draws accents on Latin and mixed Arabic/Latin lines, ASCII unchanged", async () => {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    const ts = new Typesetter(doc as unknown as PDFKit.PDFDocument);
    ts.line("Résultat : œstrogène », señor", 48, 60, { width: 400, size: 10 });
    ts.line("Patient: Smith", 48, 80, { width: 400, size: 10 });
    ts.line("Patient: عميل Dupré", 48, 100, { width: 400, size: 10 });
    const done = new Promise<void>((r) => doc.on("end", () => r()));
    doc.end();
    await done;
    const bytes = drawnBytes(Buffer.concat(chunks)).toString("latin1");
    assert.ok(bytes.includes("Résultat"));
    assert.ok(bytes.includes("\u009cstrogène"));
    assert.ok(bytes.includes("Patient:") && bytes.includes("Smith"));
    assert.ok(bytes.includes("Dupré"));
    assert.ok(!bytes.includes("R?sultat"));
  });
});
