import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accreditationDisplay, effectiveFacilityState, facilityBadge, nextFacilityState } from "./facility-state";

describe("facility verification state machine", () => {
  it("allowed paths", () => {
    assert.equal(nextFacilityState("PENDING", "SUBMIT"), "UNDER_REVIEW");
    assert.equal(nextFacilityState("UNDER_REVIEW", "APPROVE"), "VERIFIED");
    assert.equal(nextFacilityState("UNDER_REVIEW", "REJECT"), "REJECTED");
    assert.equal(nextFacilityState("REJECTED", "SUBMIT"), "UNDER_REVIEW");
    assert.equal(nextFacilityState("VERIFIED", "SUSPEND"), "SUSPENDED");
    assert.equal(nextFacilityState("SUSPENDED", "REINSTATE"), "UNDER_REVIEW");
    assert.equal(nextFacilityState("EXPIRED", "SUBMIT"), "UNDER_REVIEW");
  });
  it("forbidden shortcuts: no approval without review, no straight reinstatement to VERIFIED, REVOKED is final", () => {
    assert.equal(nextFacilityState("PENDING", "APPROVE"), null);
    assert.equal(nextFacilityState("SUSPENDED", "APPROVE"), null);
    assert.equal(nextFacilityState("REJECTED", "APPROVE"), null);
    for (const a of ["SUBMIT", "APPROVE", "REJECT", "SUSPEND", "REINSTATE", "REVOKE", "EXPIRE"] as const) assert.equal(nextFacilityState("REVOKED", a), null);
  });
  it("a VERIFIED record past its licence or approval date is EXPIRED at once, and only VERIFIED is a badge", () => {
    const now = new Date("2027-01-01");
    assert.equal(effectiveFacilityState({ state: "VERIFIED", licenceExpiresAt: new Date("2026-12-31"), validUntil: null }, now), "EXPIRED");
    assert.equal(effectiveFacilityState({ state: "VERIFIED", licenceExpiresAt: new Date("2028-01-01"), validUntil: new Date("2026-06-01") }, now), "EXPIRED");
    assert.equal(effectiveFacilityState({ state: "VERIFIED", licenceExpiresAt: new Date("2028-01-01"), validUntil: new Date("2027-06-01") }, now), "VERIFIED");
    assert.equal(facilityBadge("VERIFIED"), "VERIFIED");
    for (const s of ["PENDING", "UNDER_REVIEW", "REJECTED", "SUSPENDED", "EXPIRED", "REVOKED"] as const) assert.equal(facilityBadge(s), null);
  });
  it("accreditation shows as accredited only with verified evidence and an unexpired certificate", () => {
    const now = new Date("2027-01-01");
    assert.equal(accreditationDisplay({ status: "CLAIMED", expiresAt: new Date("2028-01-01") }, now), "CLAIMED_BY_THE_LAB");
    assert.equal(accreditationDisplay({ status: "EVIDENCE_VERIFIED", expiresAt: new Date("2028-01-01") }, now), "ACCREDITED_EVIDENCE_VERIFIED");
    assert.equal(accreditationDisplay({ status: "EVIDENCE_VERIFIED", expiresAt: new Date("2026-01-01") }, now), "EXPIRED");
    assert.equal(accreditationDisplay({ status: "REJECTED", expiresAt: new Date("2028-01-01") }, now), "REJECTED");
  });
});
