import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reconcile, type RawCounts } from "./traceability-reconciliation.core";

const ok: RawCounts = {
  orders: 2, items: 3, specimens: 2, results: 3, reportVersions: 1, releaseRecords: 1,
  specimensByStatus: { RECEIVED: 1, PROCESSING: 1 }, resultsByStatus: { RELEASED: 2, ENTERED: 1 },
  itemsWithoutSpecimen: 0, itemsWithMissingSpecimen: 0, specimensWithoutItem: 0, startedSpecimensWithoutCustody: 0, releasedResultsWithoutVersion: 0, releasedResultsWithoutReleaseRecord: 0,
};

describe("G01 S08 traceability reconciliation core (pure)", () => {
  it("a consistent chain reconciles: every invariant holds exactly", () => {
    const r = reconcile(ok);
    assert.equal(r.reconciled, true);
    assert.equal(r.invariants.length, 8);
    assert.ok(r.invariants.every((i) => i.ok && i.expected === i.actual));
  });
  it("one off-by-one in any count breaks exactly the invariant it belongs to (no tolerance)", () => {
    const broken = (patch: Partial<RawCounts>) => reconcile({ ...ok, ...patch }).invariants.filter((i) => !i.ok).map((i) => i.id);
    assert.deepEqual(broken({ specimens: 3 }), ["SPECIMEN_STATUS_SUM"]);
    assert.deepEqual(broken({ results: 4 }), ["RESULT_STATUS_SUM"]);
    assert.deepEqual(broken({ itemsWithoutSpecimen: 1 }), ["ITEM_HAS_SPECIMEN"]);
    assert.deepEqual(broken({ itemsWithMissingSpecimen: 1 }), ["ITEM_SPECIMEN_EXISTS"]);
    assert.deepEqual(broken({ specimensWithoutItem: 1 }), ["SPECIMEN_HAS_ITEM"]);
    assert.deepEqual(broken({ startedSpecimensWithoutCustody: 1 }), ["CUSTODY_RECORDED"]);
    assert.deepEqual(broken({ releasedResultsWithoutVersion: 1 }), ["RELEASED_HAS_VERSION"]);
    assert.deepEqual(broken({ releasedResultsWithoutReleaseRecord: 1 }), ["RELEASED_HAS_RECORD"]);
    assert.equal(reconcile({ ...ok, specimens: 3 }).reconciled, false);
  });
});
