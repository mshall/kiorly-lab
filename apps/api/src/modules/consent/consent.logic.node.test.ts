import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decide, type LedgerRow } from "./consent.logic";

const t0 = new Date("2026-12-01T10:00:00Z");
const g = (over: Partial<LedgerRow> = {}): LedgerRow => ({ kind: "GRANTED", grantId: "g1", orgId: "A", patientId: "p1", granteeId: "B", purpose: "LAB_REFERRAL", scopes: ["demographics"], at: t0, expiresAt: null, actorId: "s1", ...over });
const q = (over: Record<string, unknown> = {}) => ({ tenantId: "A", patientId: "p1", granteeId: "B", purpose: "LAB_REFERRAL", scope: "demographics", now: new Date(t0.getTime() + 1000), ...over });

describe("E19 consent decision (the shared contract, rebuilt from ledger rows)", () => {
  it("absent consent denies; the matching grant allows", () => {
    assert.equal(decide([], q()).allowed, false);
    assert.deepEqual(decide([g()], q()), { allowed: true, reason: "consent active", grantId: "g1" });
  });
  it("every dimension is checked: tenant, patient, grantee, purpose, scope", () => {
    for (const over of [{ tenantId: "X" }, { patientId: "p2" }, { granteeId: "C" }, { purpose: "MARKETING" }, { scope: "results" }]) assert.equal(decide([g()], q(over)).allowed, false, JSON.stringify(over));
  });
  it("not before it starts, not after it expires, not after revocation (immediately), and a later re-grant works", () => {
    assert.equal(decide([g()], q({ now: new Date(t0.getTime() - 1) })).allowed, false);
    assert.equal(decide([g({ expiresAt: new Date(t0.getTime() + 500) })], q()).allowed, false);
    assert.equal(decide([g({ expiresAt: new Date(t0.getTime() + 5000) })], q()).allowed, true);
    const revoked = [g(), g({ kind: "REVOKED", at: new Date(t0.getTime() + 500) })];
    assert.equal(decide(revoked, q()).allowed, false);
    assert.equal(decide(revoked, q({ now: new Date(t0.getTime() + 200) })).allowed, true, "before the revocation time it was valid");
    assert.equal(decide([...revoked, g({ grantId: "g2", at: new Date(t0.getTime() + 900) })], q({ now: new Date(t0.getTime() + 1000) })).allowed, true);
  });
});
