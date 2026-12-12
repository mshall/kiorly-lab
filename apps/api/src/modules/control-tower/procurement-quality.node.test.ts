import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { qualityFindings, reorderDrafts, type ItemFacts } from "./procurement-quality";

const item = (o: Partial<ItemFacts> = {}): ItemFacts => ({ itemId: "i1", code: "R1", name: "Reagent", unit: "box", reorderLevel: 10, reorderQty: 40, leadTimeDays: 7, usableQty: 50, shortDatedQty: 0, onOrderQty: 0, consumedQty: 30, windowDays: 30, hasApprovedSupplier: true, ...o });

describe("reorderDrafts", () => {
  it("suggests nothing while cover is above the level", () => { const r = reorderDrafts([item()]); assert.equal(r.drafts.length, 0); assert.equal(r.okCount, 1); });
  it("drafts a reorder when projected cover falls below the safety level, always draft-only", () => {
    const r = reorderDrafts([item({ usableQty: 6 })]); assert.equal(r.drafts.length, 1);
    assert.equal(r.drafts[0].draftOnly, true); assert.equal(r.drafts[0].status, "REORDER"); assert.ok(r.drafts[0].qty > 0);
  });
  it("does not count short-dated stock as cover", () => { assert.equal(reorderDrafts([item({ usableQty: 12, shortDatedQty: 12 })]).drafts.length, 1); });
  it("never suggests for an item with no configured level: that is a setup gap", () => {
    const r = reorderDrafts([item({ reorderLevel: 0, usableQty: 0 })]); assert.equal(r.drafts.length, 0); assert.deepEqual(r.notConfigured, ["R1"]);
  });
  it("marks the draft BLOCKED, with the reason, when no supplier is set", () => {
    const d = reorderDrafts([item({ usableQty: 2, hasApprovedSupplier: false })]).drafts[0]; assert.equal(d.status, "BLOCKED"); assert.match(d.reason, /No supplier/);
  });
});

describe("qualityFindings", () => {
  const base = { today: "2027-01-10", instruments: [{ id: "a", name: "Analyzer A" }] };
  it("treats missing evidence as a finding and a CAPA candidate, never as a pass", () => {
    const r = qualityFindings({ ...base, calibrations: [], qcRuns: [] });
    assert.deepEqual(r.findings.map((f) => f.result), ["MISSING_EVIDENCE", "MISSING_EVIDENCE"]); assert.equal(r.capaCandidates, 2); assert.equal(r.proofOfCompliance, false);
  });
  it("passes only with recent passing evidence, and a failed or stale run is not a pass", () => {
    const ok = qualityFindings({ ...base, calibrations: [{ instrumentId: "a", ref: "c1", on: "2026-12-20", pass: true }], qcRuns: [{ instrumentId: "a", ref: "q1", on: "2027-01-10", pass: true }] });
    assert.equal(ok.summary.open, 0);
    const bad = qualityFindings({ ...base, calibrations: [{ instrumentId: "a", ref: "c1", on: "2026-06-01", pass: true }], qcRuns: [{ instrumentId: "a", ref: "q1", on: "2027-01-10", pass: false }] });
    assert.deepEqual(bad.findings.map((f) => f.result), ["STALE_EVIDENCE", "FAIL"]); assert.equal(bad.summary.critical, 1);
  });
});
