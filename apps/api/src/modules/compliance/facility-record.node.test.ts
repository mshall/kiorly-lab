import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildFacilityRecord, marketplaceVerification, type AccreditationInput, type VerificationInput } from "./facility-record";

const now = new Date("2027-03-01T00:00:00Z");
const lab = { id: "lab_a", name: "Synthetic Lab" };
const ver = (o: Partial<VerificationInput> = {}): VerificationInput => ({ state: "VERIFIED", licenceNo: "L-1", licenceExpiresAt: new Date("2028-01-01"), validUntil: new Date("2027-12-01"), decidedAt: new Date("2027-01-10"), ...o });
const acc = (o: Partial<AccreditationInput> = {}): AccreditationInput => ({ status: "EVIDENCE_VERIFIED", body: "Synthetic Accreditation Body", expiresAt: new Date("2027-09-01"), testCodes: ["GLU", "CBC"], scope: "FACILITY", labId: null, ...o });

describe("facility record for Kiorex (contracts 1.18.0)", () => {
  it("only VERIFIED, EXPIRED and REVOKED travel as such; pending, review, rejected and suspended are NOT_VERIFIED", () => {
    assert.equal(marketplaceVerification("VERIFIED"), "VERIFIED");
    assert.equal(marketplaceVerification("EXPIRED"), "EXPIRED");
    assert.equal(marketplaceVerification("REVOKED"), "REVOKED");
    for (const s of ["PENDING", "UNDER_REVIEW", "REJECTED", "SUSPENDED"] as const) assert.equal(marketplaceVerification(s), "NOT_VERIFIED");
  });
  it("no record at all is NOT_VERIFIED and carries no accreditation", () => {
    const r = buildFacilityRecord(lab, null, [acc()], now);
    assert.deepEqual(r, { labId: "lab_a", name: "Synthetic Lab", verification: "NOT_VERIFIED" });
  });
  it("a verified facility with verified, unexpired accreditation names body, expiry and scope", () => {
    const r = buildFacilityRecord(lab, ver(), [acc()], now);
    assert.equal(r.verification, "VERIFIED");
    assert.equal(r.accreditationBody, "Synthetic Accreditation Body");
    assert.equal(r.accreditationValidUntil, "2027-09-01T00:00:00.000Z");
    assert.deepEqual(r.accreditationScope, ["GLU", "CBC"]);
  });
  it("claimed, rejected or expired accreditation is never named", () => {
    for (const a of [acc({ status: "CLAIMED" }), acc({ status: "REJECTED" }), acc({ expiresAt: new Date("2027-02-01") })]) assert.equal(buildFacilityRecord(lab, ver(), [a], now).accreditationBody, undefined);
  });
  it("an accreditation of another branch does not apply; this branch's does", () => {
    assert.equal(buildFacilityRecord(lab, ver(), [acc({ scope: "BRANCH", labId: "other" })], now).accreditationBody, undefined);
    assert.ok(buildFacilityRecord(lab, ver(), [acc({ scope: "BRANCH", labId: "lab_a" })], now).accreditationBody);
  });
  it("a VERIFIED record past its licence date travels as EXPIRED without accreditation", () => {
    const r = buildFacilityRecord(lab, ver({ licenceExpiresAt: new Date("2027-02-01") }), [acc()], now);
    assert.equal(r.verification, "EXPIRED");
    assert.equal(r.accreditationBody, undefined);
    assert.equal(r.verifiedAt, undefined);
  });
  it("a suspended or revoked facility never names accreditation, and no document data is present", () => {
    for (const s of ["SUSPENDED", "REVOKED"] as const) { const r = buildFacilityRecord(lab, ver({ state: s }), [acc()], now); assert.equal(r.accreditationBody, undefined); assert.deepEqual(Object.keys(r).sort().filter((k) => !["labId", "name", "verification", "licenceNo"].includes(k)), []); }
  });
  it("the latest-expiring qualifying certificate wins", () => {
    const r = buildFacilityRecord(lab, ver(), [acc({ body: "Old", expiresAt: new Date("2027-04-01") }), acc({ body: "New", expiresAt: new Date("2027-11-01") })], now);
    assert.equal(r.accreditationBody, "New");
  });
});
