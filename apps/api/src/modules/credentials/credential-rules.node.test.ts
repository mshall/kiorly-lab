import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { credentialExpiry } from "@kiorly/engines";
import { LAB_REMINDER_DAYS, eventKind, labRestrictions, toEngine, type CredentialRow } from "./credential-rules";

const ON = "2027-03-01";
let n = 0;
const row = (o: Partial<CredentialRow>): CredentialRow => ({ id: `c${++n}`, orgId: "org1", staffId: "s1", kind: "PROFESSIONAL_LICENCE", issuer: "MoH", number: "L1", status: "VERIFIED", issuedOn: "2025-01-01", expiresOn: "2028-01-01", verifiedBy: "admin2", verifiedAt: new Date("2026-01-01"), scope: null, ...o });
const allowed = (rows: CredentialRow[]) => labRestrictions(rows, { orgId: "org1", staffId: "s1", on: ON }).allowed;

describe("OB-27 Lab capability rules (engines credentialExpiry)", () => {
  it("a verified, in-date licence backs the signatory acts and technical validation", () => {
    assert.deepEqual(allowed([row({})]), ["report.release", "report.sign", "result.medical_validate", "result.technical_validate"]);
  });
  it("a lab-scientist registration backs technical validation only", () => {
    assert.deepEqual(allowed([row({ kind: "SYNDICATE_REGISTRATION" })]), ["result.technical_validate"]);
  });
  it("a lapsed licence restricts only what it backs: with a valid registration, technical validation stays", () => {
    assert.deepEqual(allowed([row({ expiresOn: "2027-02-28" }), row({ kind: "SYNDICATE_REGISTRATION" })]), ["result.technical_validate"]);
  });
  it("unverified, rejected, revoked and suspended credentials never count; nor does another staff member's or organisation's", () => {
    for (const status of ["UNVERIFIED", "REJECTED", "REVOKED", "SUSPENDED"]) assert.deepEqual(allowed([row({ status })]), [], status);
    assert.deepEqual(allowed([row({ staffId: "s2" })]), []);
    assert.deepEqual(allowed([row({ orgId: "org2" })]), []);
  });
  it("expiry day still counts; the day after does not", () => {
    assert.ok(allowed([row({ expiresOn: ON })]).includes("report.sign"));
    assert.ok(!allowed([row({ expiresOn: "2027-02-28" })]).includes("report.sign"));
  });
  it("a renewal (a second verified credential) keeps the right when the old one lapses", () => {
    assert.ok(allowed([row({ expiresOn: "2027-02-01" }), row({ expiresOn: "2029-01-01" })]).includes("report.sign"));
  });
  it("reminders at 90/60/30/14/7/0 days, then expired, each with its own dedupe key", () => {
    assert.deepEqual([...LAB_REMINDER_DAYS], [90, 60, 30, 14, 7, 0]);
    const c = toEngine(row({ expiresOn: "2027-03-15" }));
    const a = credentialExpiry.expiryAlerts([c], "org1", ON, LAB_REMINDER_DAYS);
    assert.deepEqual(a.map((x) => [x.threshold, x.level]), [[14, "WARNING"]]);
    assert.notEqual(credentialExpiry.expiryAlerts([c], "org1", "2027-03-15", LAB_REMINDER_DAYS)[0]!.dedupeKey, a[0]!.dedupeKey);
    assert.equal(credentialExpiry.expiryAlerts([c], "org1", "2027-03-16", LAB_REMINDER_DAYS)[0]!.level, "EXPIRED");
  });
  it("event kinds stay within the contract enum", () => {
    assert.equal(eventKind("SPECIALTY_CERTIFICATE"), "SPECIALTY_CERTIFICATE");
    assert.equal(eventKind("ANYTHING"), "OTHER");
  });
});
