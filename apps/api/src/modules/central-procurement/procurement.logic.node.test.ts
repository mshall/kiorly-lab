import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canMove, consolidate, estimateUnitCost, mergeLines, selfDecision } from "./procurement.logic";

describe("central procurement rules (pure)", () => {
  it("status machine: nothing moves out of a final state, ordering needs approval", () => {
    assert.ok(canMove("DRAFT", "SUBMITTED")); assert.ok(canMove("SUBMITTED", "APPROVED")); assert.ok(canMove("APPROVED", "ORDERED"));
    assert.ok(!canMove("DRAFT", "APPROVED"), "approval needs a submitted request"); assert.ok(!canMove("SUBMITTED", "ORDERED"), "ordering needs approval");
    for (const f of ["REJECTED", "ORDERED", "CANCELLED"]) for (const t of ["DRAFT", "SUBMITTED", "APPROVED", "ORDERED", "CANCELLED"]) assert.ok(!canMove(f, t), `${f} -> ${t}`);
    assert.ok(!canMove("NOPE", "DRAFT"));
  });
  it("maker-checker", () => { assert.equal(selfDecision("a", "a"), true); assert.equal(selfDecision("a", "b"), false); });
  it("merges duplicate items inside one request and rounds to 3 decimals", () => {
    assert.deepEqual(mergeLines([{ itemId: "i1", qty: 1.1 }, { itemId: "i2", qty: 2 }, { itemId: "i1", qty: 2.2 }]), [{ itemId: "i1", qty: 3.3 }, { itemId: "i2", qty: 2 }]);
  });
  it("consolidates per item across branches with the per-branch split and request numbers", () => {
    const c = consolidate([
      { id: "1", number: "PR-1", labId: "b", status: "APPROVED", lines: [{ itemId: "x", qty: 5 }, { itemId: "y", qty: 1 }] },
      { id: "2", number: "PR-2", labId: "a", status: "APPROVED", lines: [{ itemId: "x", qty: 2.5 }] },
      { id: "3", number: "PR-3", labId: "b", status: "APPROVED", lines: [{ itemId: "x", qty: 1 }] },
    ]);
    assert.deepEqual(c, [
      { itemId: "x", totalQty: 8.5, byBranch: [{ labId: "a", qty: 2.5, requests: ["PR-2"] }, { labId: "b", qty: 6, requests: ["PR-1", "PR-3"] }] },
      { itemId: "y", totalQty: 1, byBranch: [{ labId: "b", qty: 1, requests: ["PR-1"] }] },
    ]);
    assert.deepEqual(consolidate([]), []);
    assert.equal(consolidate([{ id: "1", number: "P", labId: "a", status: "APPROVED", lines: [{ itemId: "x", qty: 0.1 }] }, { id: "2", number: "Q", labId: "a", status: "APPROVED", lines: [{ itemId: "x", qty: 0.2 }] }])[0]!.totalQty, 0.3);
  });
  it("estimated unit cost: last price, else average, else zero", () => {
    assert.equal(estimateUnitCost({ lastUnitCost: 12, avgUnitCost: 10 }), 12); assert.equal(estimateUnitCost({ lastUnitCost: null, avgUnitCost: 10 }), 10);
    assert.equal(estimateUnitCost({ lastUnitCost: 0, avgUnitCost: 0 }), 0); assert.equal(estimateUnitCost({ lastUnitCost: null, avgUnitCost: 0 }), 0);
  });
});
