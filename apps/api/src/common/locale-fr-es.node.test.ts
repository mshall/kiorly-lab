import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { z } from "zod";
import { LOCALES, isLocale, normalizeLocale, servedLocale } from "./locale";
import { latinSafe, isLatinDrawable } from "./pdf-latin";
import { FR_ES_TEMPLATES, MESSAGE_TEMPLATES, renderMessage, servedTemplateLocale, toLocale } from "../adapters/message-templates";
import { renderReportPdf, type ReportModel } from "../modules/release/report-pdf";

// KIORLY_I18N_FR_ES, W2-LB-API: ar and en stay as they were, fr and es are additive and never serve critical copy before native review.
describe("locale validators accept ar|en|fr|es additively", () => {
  const schema = z.enum(LOCALES);
  it("accepts the four languages and rejects others", () => {
    for (const l of ["ar", "en", "fr", "es"]) assert.equal(schema.safeParse(l).success, true, l);
    for (const l of ["de", "AR", "", "fr-FR"]) assert.equal(schema.safeParse(l).success, false, l);
  });
  it("normalises BCP-47 tags to a supported base language", () => {
    assert.equal(normalizeLocale("fr-CA"), "fr"); assert.equal(normalizeLocale("es_419"), "es"); assert.equal(normalizeLocale("ar-EG"), "ar");
    assert.equal(normalizeLocale("de"), "en"); assert.equal(normalizeLocale(undefined, "ar"), "ar"); assert.equal(isLocale("fr"), true);
  });
  it("critical copy requested in fr/es is served from the English source and marked degraded", () => {
    assert.deepEqual(servedLocale("fr", true), { locale: "en", degraded: true });
    assert.deepEqual(servedLocale("es", true), { locale: "en", degraded: true });
    assert.deepEqual(servedLocale("fr", false), { locale: "fr", degraded: false });
    assert.deepEqual(servedLocale("ar", true), { locale: "ar", degraded: false });
  });
});

describe("message templates", () => {
  it("the ar and en wording is unchanged (hash pinned)", () => {
    assert.equal(createHash("sha256").update(JSON.stringify(MESSAGE_TEMPLATES)).digest("hex"), "f54a14bf4c772e35c4db314669b6eac21295a34ca9c52cbddb096fe74727bc0d");
  });
  it("operational templates have French (vous) and Spanish (usted) and keep every {placeholder}", () => {
    for (const [id, v] of Object.entries(FR_ES_TEMPLATES)) {
      const src = MESSAGE_TEMPLATES[id]!;
      for (const l of ["fr", "es"] as const) {
        const ph = (s?: string) => (s?.match(/\{\w+\}/g) ?? []).sort().join();
        assert.equal(ph(v[l].text), ph(src.en.text), `${id} ${l} text`);
        assert.equal(ph(v[l].subject), ph(src.en.subject), `${id} ${l} subject`);
        assert.ok(Boolean(v[l].subject) === Boolean(src.en.subject), `${id} ${l} subject presence`);
        assert.doesNotMatch(v[l].text, /[؀-ۿ]/);
      }
    }
    assert.match(renderMessage("TODO_NEEDS_HUMAN_REPORT_OTP", { otp: "123456" }, "fr").text, /code de vérification.*123456/);
    assert.match(renderMessage("TODO_NEEDS_HUMAN_REPORT_OTP", { otp: "123456" }, "es").text, /código de verificación.*123456/);
  });
  it("clinical, financial and safety templates are NOT served in fr/es: the English source is used", () => {
    const held = Object.keys(MESSAGE_TEMPLATES).filter((id) => !FR_ES_TEMPLATES[id]);
    for (const id of ["TODO_NEEDS_HUMAN_REPORT_DELIVERY", "TODO_NEEDS_HUMAN_RESULT_READY", "TODO_NEEDS_HUMAN_REPORT_CORRECTED", "TODO_NEEDS_HUMAN_CRITICAL_ALERT", "TODO_NEEDS_HUMAN_CRITICAL_ESCALATION",
      "TODO_NEEDS_HUMAN_RECOLLECTION_NOTICE", "TODO_NEEDS_HUMAN_SAFETY_PROMPT", "TODO_NEEDS_HUMAN_SAFETY_ALERT", "TODO_NEEDS_HUMAN_INVOICE_EMAIL", "TODO_NEEDS_HUMAN_PAYMENT_RECEIPT", "TODO_NEEDS_HUMAN_PAYMENT_LINK"]) {
      assert.ok(held.includes(id), id);
      for (const l of ["fr", "es"] as const) {
        assert.equal(servedTemplateLocale(id, l), "en", `${id} ${l}`);
        assert.deepEqual(renderMessage(id, { orderNumber: "O1", link: "u", invoiceNumber: "I1", total: "1", currency: "EGP", outstanding: "0", amount: "1", level: 1 }, l), renderMessage(id, { orderNumber: "O1", link: "u", invoiceNumber: "I1", total: "1", currency: "EGP", outstanding: "0", amount: "1", level: 1 }, "en"));
      }
    }
  });
  it("toLocale maps tags and falls back to English", () => { assert.equal(toLocale("fr-FR"), "fr"); assert.equal(toLocale("es-MX"), "es"); assert.equal(toLocale("ar"), "ar"); assert.equal(toLocale("zz"), "en"); assert.equal(toLocale(undefined), "en"); });
});

describe("report PDF in four languages (latinSafe path)", () => {
  const model = (name: string, language?: "AR" | "EN"): ReportModel => ({
    reportId: "r1", version: 1, labName: "Laboratoire Étoile", orderNumber: "ORD-1", accessions: ["A1"],
    patient: { name, sex: "F", dateOfBirth: "1990-05-10" }, collectedAt: null, signedBy: "Dr. Noëlle Muñoz", signatoryLicenceNo: "L-1", signedAt: "2026-12-16",
    lines: [{ test: "Numération", analyte: "Hémoglobine", value: "13.4", unit: "g/dL", range: "12-16", flag: "" }],
    ...(language ? { template: { language, accentColor: "#112233", showQr: false, showRanges: true } } : {}),
  });
  it("accents survive latinSafe (French and Spanish names are drawable, not '?')", () => {
    for (const s of ["Élodie Müller-Çelik", "Noëlle Muñoz", "¿Señor Núñez?", "Œuvre d’art", "Hémoglobine glyquée"]) { assert.equal(latinSafe(s), s); assert.ok(isLatinDrawable(s)); }
    assert.equal(latinSafe("12 345"), "12 345");
  });
  for (const [locale, name] of [["ar", "أميرة سامي"], ["en", "Amira Samy"], ["fr", "Élodie Lefèvre"], ["es", "José Núñez Peña"]] as const) {
    it(`renders a valid PDF for a ${locale} patient`, async () => {
      const buf = await renderReportPdf(model(name));
      assert.equal(buf.subarray(0, 4).toString(), "%PDF");
      assert.ok(buf.length > 1500);
      assert.equal(buf.toString("latin1").includes("IBMPlexSansArabic"), locale === "ar"); // Arabic stays on the embedded font, fr/es stay on Latin Helvetica
    });
  }
  it("report labels are the template's: fr and es recipients get the approved English layout (report wording is held), Arabic only when the template says AR", async () => {
    const font = async (language?: "AR" | "EN") => (await renderReportPdf(model("José Núñez", language))).toString("latin1").includes("IBMPlexSansArabic");
    assert.deepEqual([await font(), await font("EN"), await font("AR")], [false, false, true]);
  });
  it("patient, test, analyte, unit and result values are passed through unchanged", async () => {
    const m = model("Élodie Lefèvre");
    const before = JSON.stringify(m.lines);
    await renderReportPdf(m);
    assert.equal(JSON.stringify(m.lines), before);
  });
});
