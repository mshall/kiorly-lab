import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FHIR_TYPES, bundleSummary, canCancel, canDecide, canSubmit, fhirFileName, fhirQuery, fhirSearchPath, isOwnRequest, moduleNavVisible, previewJson, rangeBad, validateLines } from "./chain-pure";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const en = JSON.parse(read("../../locales/en.json"));
const ar = JSON.parse(read("../../locales/ar.json"));
const get = (o: any, path: string) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);

describe("FHIR export screen: request building", () => {
  it("covers exactly the five exported resource types", () => assert.deepEqual([...FHIR_TYPES], ["Patient", "ServiceRequest", "Specimen", "Observation", "DiagnosticReport"]));
  it("clamps _count to 1..100 and _page to 1 or more, with the API defaults for junk", () => {
    assert.equal(fhirQuery({ count: 500, page: 0 }), "_count=100&_page=1");
    assert.equal(fhirQuery({ count: "abc", page: "x" }), "_count=50&_page=1");
    assert.equal(fhirQuery({ count: "25", page: "3" }), "_count=25&_page=3");
  });
  it("encodes the patient filter and drops it for Patient (whose search has none)", () => {
    assert.equal(fhirSearchPath("Observation", { patient: " a b&c ", count: 10, page: 2 }), "/fhir/Observation?patient=a+b%26c&_count=10&_page=2");
    assert.equal(fhirSearchPath("Patient", { patient: "x" }), "/fhir/Patient?_count=50&_page=1");
  });
  it("file names say what was exported", () => { assert.equal(fhirFileName("Specimen", 2), "fhir-Specimen-page2.json"); assert.equal(fhirFileName("Patient", 1, "p1"), "fhir-Patient-p1.json"); });
  it("bundle summary counts entries, notices a next link and never invents a total", () => {
    const s = bundleSummary({ resourceType: "Bundle", link: [{ relation: "self" }, { relation: "next" }], entry: [{ resource: { resourceType: "Patient" } }, { resource: { resourceType: "Patient" } }] });
    assert.deepEqual(s, { count: 2, hasNext: true, total: null, byType: { Patient: 2 } });
    assert.deepEqual(bundleSummary({}), { count: 0, hasNext: false, total: null, byType: {} });
  });
  it("preview is cut for display only", () => {
    assert.equal(previewJson({ a: 1 }).cut, false);
    const big = previewJson({ s: "x".repeat(10_000) }, 100); assert.equal(big.cut, true); assert.equal(big.text.length, 100);
  });
});

describe("module navigation switch rule", () => {
  it("is shown when the switch is on, hidden when off, except for people who can change settings", () => {
    assert.equal(moduleNavVisible(true, false), true);
    assert.equal(moduleNavVisible(false, false), false);
    assert.equal(moduleNavVisible(false, true), true);
    assert.equal(moduleNavVisible(undefined, false), false);
  });
});

describe("central procurement screen rules", () => {
  it("maker-checker: your own request cannot be decided by you, and only submitted requests can be decided", () => {
    assert.equal(isOwnRequest({ status: "SUBMITTED", requestedBy: "u1" }, "u1"), true);
    assert.equal(canDecide({ status: "SUBMITTED", requestedBy: "u1" }, "u1", true), false);
    assert.equal(canDecide({ status: "SUBMITTED", requestedBy: "u1" }, "u2", true), true);
    assert.equal(canDecide({ status: "SUBMITTED", requestedBy: "u1" }, "u2", false), false);
    assert.equal(canDecide({ status: "APPROVED", requestedBy: "u1" }, "u2", true), false);
    assert.equal(isOwnRequest({ status: "SUBMITTED", requestedBy: "u1" }, undefined), false);
  });
  it("submit and cancel follow the API state machine", () => {
    assert.equal(canSubmit({ status: "DRAFT" }), true); assert.equal(canSubmit({ status: "SUBMITTED" }), false);
    for (const s of ["DRAFT", "SUBMITTED", "APPROVED"]) assert.equal(canCancel({ status: s }), true, s);
    for (const s of ["REJECTED", "ORDERED", "CANCELLED"]) assert.equal(canCancel({ status: s }), false, s);
  });
  it("line validation merges duplicates, ignores empty rows and refuses bad quantities", () => {
    assert.deepEqual(validateLines([{ itemId: "a", qty: "2" }, { itemId: "a", qty: "3.5" }, { itemId: "", qty: "" }]), { ok: true, lines: [{ itemId: "a", qty: 5.5 }] });
    assert.deepEqual(validateLines([{ itemId: "", qty: "" }]), { ok: false, error: "none" });
    assert.deepEqual(validateLines([{ itemId: "a", qty: "0" }]), { ok: false, error: "qty" });
    assert.deepEqual(validateLines([{ itemId: "", qty: "4" }]), { ok: false, error: "qty" });
    assert.deepEqual(validateLines([{ itemId: "a", qty: "abc" }]), { ok: false, error: "qty" });
    assert.deepEqual(validateLines([{ itemId: "a", qty: "1000001" }]), { ok: false, error: "qty" });
  });
  it("accounting range check", () => { assert.equal(rangeBad("2026-01-02", "2026-01-01"), true); assert.equal(rangeBad("2026-01-01", "2026-01-01"), false); assert.equal(rangeBad("", "2026-01-01"), true); });
});

describe("honest wording of the new screens", () => {
  it("the FHIR screen says not validated, not certified and no profile in both languages", () => {
    assert.match(String(get(en, "lx.fhir.notCertified")), /not been validated/);
    assert.match(String(get(en, "lx.fhir.notCertified")), /not certified/);
    assert.match(String(get(en, "lx.fhir.notCertified")), /No national or international profile/);
    assert.match(String(get(ar, "lx.fhir.notCertified")), /غير معتمد/);
  });
  it("the FHIR mapping notes make no UCUM or SNOMED claim and say withdrawn results carry no value", () => {
    assert.match(String(get(en, "lx.fhir.map.units")), /no UCUM claim/);
    assert.match(String(get(en, "lx.fhir.map.withdrawn")), /entered-in-error/);
    assert.doesNotMatch(String(get(en, "lx.fhir.title")) + String(get(en, "lx.fhir.sub")), /certified|compliant|conformant/i);
  });
  it("the accounting screen says it is not an audited statement; purchase orders are commitments", () => {
    assert.match(String(get(en, "lx.ac.notAudited")), /not an audited statement/);
    assert.match(String(get(en, "lx.ac.notAudited")), /commitments, not costs/);
  });
  it("maker-checker and the all-or-nothing ordering are stated", () => {
    assert.match(String(get(en, "lx.pr.makerChecker")), /cannot approve or reject a request you made/);
    assert.match(String(get(en, "lx.pr.makeOrdersBody")), /Nothing is sent to a supplier/);
  });
  it("the nav entries are gated by a permission and by a switch, and the routes exist", () => {
    const shell = read("../../components/AppShell.tsx"), app = read("../../app/App.tsx");
    for (const [to, perm, flag] of [["/procurement", "inventory.read", "chain"], ["/chain-accounting", "billing.read", "chain"], ["/fhir-export", "fhir.read", "fhir"]]) {
      assert.match(shell, new RegExp(`to: "${to}"[^}]*perm: "${perm!.replace(".", "\\.")}", flag: "${flag}"`), to);
      assert.ok(app.includes(`path="${to!.slice(1)}"`), `route ${to}`);
    }
    assert.match(shell, /moduleNavVisible/);
  });
  it("every new page is in the locale files for both languages (nav titles)", () => {
    for (const k of ["procurement", "chainAccounting", "fhirExport"]) { assert.equal(typeof en.nav[k], "string"); assert.match(String(ar.nav[k]), /[؀-ۿ]/); }
  });
});
