import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CriticalPayload, DeltaPayload, canApprove, canonicalPayload, samePayload } from "./safety-rules.logic";

describe("E22 safety rule logic (contract: platform/engines/safety-rules.ts)", () => {
  const draft = { state: "DRAFT", authorId: "a" };
  it("maker-checker: a different person with a clinical role and a valid licence, on a draft only", () => {
    assert.deepEqual(canApprove(draft, { id: "b", role: "AUTHORIZED_SIGNATORY", licenceExpired: false }), { ok: true });
    assert.deepEqual(canApprove(draft, { id: "b", role: "LAB_DIRECTOR", licenceExpired: false }), { ok: true });
    assert.deepEqual(canApprove(draft, { id: "a", role: "LAB_DIRECTOR", licenceExpired: false }), { ok: false, code: "AUTHOR_CANNOT_APPROVE" });
    for (const role of ["OWNER", "TECHNOLOGIST", "SUPERVISOR", "BRANCH_MANAGER", "FINANCE", "RECEPTION", "PHLEBOTOMIST"] as const) assert.deepEqual(canApprove(draft, { id: "b", role, licenceExpired: false }), { ok: false, code: "APPROVER_NOT_CLINICAL" }, role);
    assert.deepEqual(canApprove(draft, { id: "b", role: "LAB_DIRECTOR", licenceExpired: true }), { ok: false, code: "APPROVER_LICENCE_EXPIRED" });
    for (const state of ["APPROVED", "RETIRED", "REJECTED", "WITHDRAWN"]) assert.deepEqual(canApprove({ state, authorId: "a" }, { id: "b", role: "LAB_DIRECTOR", licenceExpired: false }), { ok: false, code: "RULE_NOT_DRAFT" });
  });
  it("payloads: a critical rule needs a limit, an ordered range and an acknowledgement window; delta limits are positive", () => {
    assert.ok(CriticalPayload.safeParse({ criticalHigh: 500, ackWithinMinutes: 30 }).success);
    assert.ok(!CriticalPayload.safeParse({ ackWithinMinutes: 30 }).success, "no limit");
    assert.ok(!CriticalPayload.safeParse({ criticalLow: 10, criticalHigh: 10, ackWithinMinutes: 30 }).success, "low must be below high");
    assert.ok(!CriticalPayload.safeParse({ criticalHigh: 5, ackWithinMinutes: 0 }).success);
    assert.ok(!CriticalPayload.safeParse({ criticalHigh: 5, ackWithinMinutes: 30, extra: 1 }).success, "strict");
    assert.ok(DeltaPayload.safeParse({ maxDeltaPercent: 50, deltaWindowDays: 30 }).success);
    assert.ok(!DeltaPayload.safeParse({ maxDeltaPercent: -1 }).success);
    assert.ok(!DeltaPayload.safeParse({ deltaWindowDays: 0 }).success);
  });
  it("canonical payloads compare by value, missing keys are null", () => {
    const a = canonicalPayload("CRITICAL_VALUE", { criticalHigh: "500", ackWithinMinutes: 30 });
    assert.deepEqual(a, { criticalLow: null, criticalHigh: 500, ackWithinMinutes: 30 });
    assert.ok(samePayload(a, canonicalPayload("CRITICAL_VALUE", { criticalLow: null, criticalHigh: 500, ackWithinMinutes: 30 })));
    assert.ok(!samePayload(a, canonicalPayload("CRITICAL_VALUE", { criticalHigh: 501, ackWithinMinutes: 30 })));
  });
});
