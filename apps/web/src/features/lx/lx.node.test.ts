import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { csv, toIso } from "./lx-pure";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const en = JSON.parse(read("../../locales/en.json"));
const ar = JSON.parse(read("../../locales/ar.json"));
const get = (o: any, path: string) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);

describe("lab programme screens: helpers", () => {
  it("toIso turns a date input into midnight UTC and leaves empty alone", () => {
    assert.equal(toIso("2027-03-05"), "2027-03-05T00:00:00.000Z");
    assert.equal(toIso(""), undefined);
  });
  it("csv splits on commas, semicolons and spaces and drops empties", () => {
    assert.deepEqual(csv("GLU, tsh;KFT  hba1c,,"), ["GLU", "tsh", "KFT", "hba1c"]);
    assert.deepEqual(csv("  "), []);
  });
});

/** Enum values the API can return, per dynamic key family (from the Prisma enums and the service code). A value without a key would show raw to the user. */
const FAMILIES: Record<string, string[]> = {
  "lx.st": ["VERIFIED", "EVIDENCE_VERIFIED", "ACTIVE", "APPROVED", "ACCEPTED", "PAID", "RESOLVED", "CONFIRMED", "CLOSED", "RECEIVED", "RETURNED", "CREDITED", "COMPETENT", "AVAILABLE", "FULFILLED", "REACHED", "HARDWARE_VALIDATED", "PENDING", "UNDER_REVIEW", "PENDING_APPROVAL", "INVITED", "SENT", "IN_TRANSIT", "REQUESTED", "CLAIMED", "ISSUED", "PARTIALLY_PAID", "OPEN", "SNOOZED", "PLANNED", "IN_PROGRESS", "COMPLETED", "QUARANTINE", "PROTOCOL_TESTED", "SIMULATED", "UNREGISTERED", "LEFT_MESSAGE", "MINOR", "MAJOR", "OBSERVATION", "REJECTED", "REVOKED", "SUSPENDED", "EXPIRED", "FAILED", "DISPUTED", "NOT_REACHED", "NOT_YET_COMPETENT", "NOT_ASSESSED", "DECLINED", "DRAFT", "CANCELLED", "ENDED", "SUPERSEDED", "VOID", "SUBMITTED", "ORDERED", "WITHDRAWN", "DEPLETED", "NONE", "NO_DATA", "NOT_MEASURABLE_HERE", "MEASURED", "USED", "ASSIGNED", "DISMISSED", "COVERED", "MISSING", "ACCREDITED_EVIDENCE_VERIFIED", "CLAIMED_BY_THE_LAB", "PENDING", "UNDER_REVIEW"],
  "lx.fac.scope": ["FACILITY", "BRANCH", "TEST_SCOPE"], "lx.fac.actor": ["STAFF", "PLATFORM", "SYSTEM"],
  "lx.pol.kinds": ["RESTRICTED_TEST", "HOME_COLLECTION_ALLOWED", "RETENTION", "CRITICAL_WINDOW"],
  "lx.net.ev": ["CREATED", "SENT", "ACCEPTED", "REJECTED", "RECEIVED", "FAILED", "FAILED_AT_RECEIPT", "CANCELLED", "RECOLLECTION_REQUESTED", "RESULTS_RETURNED"],
  "lx.net.roles": ["SENDER", "PERFORMER", "ISSUER", "PAYER"], "lx.net.dir": ["INVITED_BY_ME", "INVITED_ME"], "lx.net.by": ["us", "partner"],
  "lx.ac.cols": ["invoices", "grossSales", "discounts", "revenue", "vatLines", "refunds", "collectedTotal", "reagentCost", "expenses", "netBeforeUnallocated", "procurementCommitted"], "lx.fhir.map": ["released", "withdrawn", "units", "ids", "excluded", "scope", "audit"],
  "errors": ["CENTRAL_PROCUREMENT_DISABLED", "SELF_APPROVAL_NOT_ALLOWED", "ITEM_HAS_NO_SUPPLIER", "REQUESTS_NOT_APPROVED", "NOTHING_TO_ORDER", "PROCUREMENT_ILLEGAL_TRANSITION", "PROCUREMENT_REQUEST_NOT_FOUND", "ITEM_NOT_FOUND", "NOT_YOUR_REQUEST"],
  "lx.net.reasons": ["WRONG_PRICE", "TEST_NOT_PERFORMED", "DUPLICATE_BILLING", "QUALITY", "OTHER"], "lx.net.resActions": ["CREDIT", "REJECT", "WITHDRAW"],
  "lx.cf.kinds": ["MESSAGING_PROVIDER", "INTERNET", "SYSTEM", "OTHER"], "lx.cf.methods": ["PHONE_CALL", "IN_PERSON", "SMS_MANUAL", "OTHER"], "lx.cf.ch": ["SMS", "WHATSAPP", "PUSH", "VOICE"], "lx.cf.lvl": ["0", "1", "2"], "lx.cf.day": ["0", "1", "2", "3", "4", "5", "6"],
  "lx.dev.valLabel": ["SIMULATED", "PROTOCOL_TESTED", "HARDWARE_VALIDATED", "UNREGISTERED"],
  "lx.eo.trust": ["PLATFORM_ATTESTED", "PRACTITIONER_SIGNED", "LEGALLY_SIGNED"], "lx.eo.reject": ["PRESCRIBER_NOT_VERIFIED", "ISSUED_IN_FUTURE", "UNTRUSTED_LEVEL", "VERSION_MISMATCH"],
  "lx.rv.codes": ["WRONG_PATIENT", "WRONG_DOCUMENT", "CLERICAL_ERROR", "OTHER"], "lx.rv.exc": ["SINGLE_SIGNATORY_LAB", "NO_SECOND_SIGNATORY", "POLICY_SINGLE_CHOSEN"],
  "lx.sx.kinds": ["RELABEL", "REASSIGN_ORDER"], "lx.sx.reasons": ["LABEL_UNREADABLE", "LABEL_DAMAGED", "WRONG_LABEL_PRINTED", "DUPLICATE_ACCESSION", "PRE_PRINTED_LABEL_SWAP", "OTHER"],
  "lx.kpi.status": ["MEASURED", "NO_DATA", "NOT_MEASURABLE_HERE"], "lx.kpi.src": ["DATABASE", "PROCESS", "NOT_MEASURABLE_HERE"],
  "lx.cr.freq": ["DAILY", "WEEKLY", "MONTHLY"],
};

describe("lab programme screens: every value the API can return has an English and an Arabic text", () => {
  for (const [family, values] of Object.entries(FAMILIES)) it(family, () => {
    for (const v of values) {
      assert.equal(typeof get(en, `${family}.${v}`), "string", `en ${family}.${v}`);
      assert.match(String(get(ar, `${family}.${v}`)), /[؀-ۿ]/, `ar ${family}.${v}`);
    }
  });
});

describe("lab programme screens: honest wording", () => {
  const wordsIn = (s: string) => s.toLowerCase();
  it("no device status text says certified or approved, and only the hardware status says validated", () => {
    for (const k of ["SIMULATED", "PROTOCOL_TESTED", "UNREGISTERED"]) {
      const text = wordsIn(String(get(en, `lx.dev.valLabel.${k}`)));
      assert.doesNotMatch(text, /certif|approved|validated/, k);
    }
    assert.doesNotMatch(wordsIn(String(get(en, "lx.dev.valLabel.HARDWARE_VALIDATED"))), /certif|approved/);
    assert.match(wordsIn(String(get(en, "lx.dev.valLabel.PROTOCOL_TESTED"))), /no instrument was connected/);
  });
  it("the KPI screen says targets are unvalidated and an empty window is 'no data yet'", () => {
    assert.match(String(get(en, "lx.kpi.honesty")), /no data yet/i);
    assert.match(String(get(en, "lx.kpi.honesty")), /no load test/i);
    assert.match(String(get(en, "lx.kpi.unvalidated")), /not validated/i);
  });
  it("the inbox is labelled mock in both languages", () => {
    assert.match(String(get(en, "lx.ib.mockBadge")), /mock/i);
    assert.match(String(get(en, "lx.ib.mock")), /MOCK ONLY/);
    assert.match(String(get(ar, "lx.ib.mock")), /تجريبي/);
  });
  it("accreditation is described as a claim until verified, and facility verification never self-approves", () => {
    assert.match(String(get(en, "lx.fac.claimedOnly")), /only after the platform verifies/);
    assert.match(String(get(en, "lx.fac.honesty")), /Nothing on this page approves the lab itself/);
    assert.match(String(get(en, "lx.qx.evidenceNote")), /not an accreditation/);
  });
  it("order trust wording never claims a legal signature for the platform attestation", () => {
    assert.match(String(get(en, "lx.eo.trust.PLATFORM_ATTESTED")), /not a legally recognised signature/);
  });
  it("the unmatched-results text says results are never applied automatically", () => {
    assert.match(String(get(en, "lx.dev.unmatchedNote")), /never applied automatically/);
  });
});

describe("lab programme screens: navigation and routes", () => {
  const shell = read("../../components/AppShell.tsx");
  const app = read("../../app/App.tsx");
  const paths = [...shell.matchAll(/\{ to: "(\/[a-z-]+)", key: "([A-Za-z]+)", icon: \w+, perm: "([a-z.]+)"/g)];
  it("every nav entry has a route, a label in both languages and a permission", () => {
    assert.ok(paths.length >= 30);
    for (const [, to, key, perm] of paths) {
      assert.ok(perm && perm.includes("."), `${to} has a permission`);
      assert.ok(to === "/" || app.includes(`path="${to.slice(1)}"`), `route for ${to}`);
      assert.equal(typeof en.nav[key!], "string", `en nav.${key}`);
      assert.match(String(ar.nav[key!]), /[؀-ۿ]/, `ar nav.${key}`);
    }
  });
  it("the new screens are all in the navigation and the public storefront page needs no sign-in", () => {
    for (const to of ["/procurement", "/chain-accounting", "/fhir-export", "/compliance", "/network", "/intake", "/critical-fallback", "/revocations", "/specimen-exceptions", "/devices", "/kpi", "/consolidated", "/storefront", "/inbox", "/inventory-extras", "/quality-extras"]) assert.ok(paths.some((p) => p[1] === to), to);
    const publicRoute = app.indexOf('path="/s/:slug"'), privateShell = app.indexOf("<AppShell />");
    assert.ok(publicRoute > 0 && publicRoute < privateShell, "storefront route is outside the signed-in shell");
  });
});
