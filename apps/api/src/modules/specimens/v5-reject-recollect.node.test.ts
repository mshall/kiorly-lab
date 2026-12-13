import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextSpecimenStatus } from "./specimen-state";
import { collectReplacement, rejectAndRecollect, seedReceived } from "./v5-reject-recollect.core";

describe("V5 P1 lab reject + recollection (flags OFF, synthetic)", () => {
  it("haemolysed receipt is rejected and a new pending specimen is requested", () => {
    const after = rejectAndRecollect(seedReceived(), "spec-1", "HAEMOLYSED");
    const rejected = after.specimens.find((s) => s.id === "spec-1")!;
    const replacement = after.specimens.find((s) => s.recollectOfId === "spec-1")!;
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.rejectionReason, "HAEMOLYSED");
    assert.equal(replacement.status, "PENDING_COLLECTION");
    assert.equal(after.requests[0]!.status, "REQUESTED");
    assert.equal(after.requests[0]!.newSpecimenId, replacement.id);
    assert.equal(nextSpecimenStatus("REJECTED", "collect"), null);
    assert.equal(nextSpecimenStatus("REJECTED", "reject"), null);
  });

  it("collecting the replacement closes the request; the rejected row stays rejected", () => {
    const rejected = rejectAndRecollect(seedReceived(), "spec-1", "MISLABELLED");
    const closed = collectReplacement(rejected, rejected.requests[0]!.id);
    assert.equal(closed.requests[0]!.status, "COLLECTED");
    assert.equal(closed.specimens.find((s) => s.id === "spec-1")!.status, "REJECTED");
    assert.equal(closed.specimens.find((s) => s.recollectOfId === "spec-1")!.status, "COLLECTED");
    assert.throws(() => collectReplacement(closed, closed.requests[0]!.id), /RECOLLECTION_NOT_OPEN/);
    assert.throws(() => rejectAndRecollect(closed, "spec-1", "HAEMOLYSED"), /ILLEGAL_SPECIMEN_TRANSITION/);
  });
});
