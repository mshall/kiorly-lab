import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { opaquePatientRef, worklistPriority } from "./gateway-worklist.service";

describe("gateway worklist (pure)", () => {
  it("the patient reference is opaque, stable, and differs per patient and per organisation", () => {
    const a = opaquePatientRef("org1", "patient1");
    assert.match(a, /^pt_[0-9a-f]{20}$/); assert.equal(a, opaquePatientRef("org1", "patient1"));
    assert.notEqual(a, opaquePatientRef("org1", "patient2")); assert.notEqual(a, opaquePatientRef("org2", "patient1"));
    assert.ok(!a.includes("patient1"));
  });
  it("priority falls back to routine for anything unknown", () => {
    assert.deepEqual(["STAT", "URGENT", "ROUTINE", "x", null, undefined].map(worklistPriority), ["STAT", "URGENT", "ROUTINE", "ROUTINE", "ROUTINE", "ROUTINE"]);
  });
});
