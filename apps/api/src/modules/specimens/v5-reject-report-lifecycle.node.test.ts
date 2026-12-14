import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  reportVersionHistory,
  runRejectToCorrectedReportScenario,
  seedOrderForRejectScenario,
} from "./v5-reject-report-lifecycle.core";
import { rejectAndRecollect } from "./v5-reject-recollect.core";

describe("Enterprise §28 lab: reject → replacement → release → corrected report (synthetic, flags OFF)", () => {
  it("rejected specimen stays rejected; replacement analytes; v1 and v2 reports preserved with lineage", () => {
    const end = runRejectToCorrectedReportScenario();
    const rejected = end.specimens.find((s) => s.id === "spec-1")!;
    const replacement = end.specimens.find((s) => s.recollectOfId === "spec-1")!;
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.rejectionReason, "HAEMOLYSED");
    assert.equal(replacement.status, "PROCESSING");
    assert.equal(end.requests[0]!.status, "COLLECTED");

    const versions = reportVersionHistory(end, end.orderId);
    assert.deepEqual(
      versions.map((v) => [v.version, v.status, v.supersedesId !== null]),
      [
        [1, "RELEASED", false],
        [2, "RELEASED", true],
      ],
    );
    assert.equal(versions[1]!.correctionReason, "transcription error (synthetic)");

    const superseded = end.results.find((r) => r.status === "SUPERSEDED")!;
    const current = end.results.find((r) => r.status === "RELEASED" && r.supersedesResultId === superseded.id)!;
    assert.equal(superseded.value, 95);
    assert.equal(current.value, 104);

    assert.ok(end.history.some((h) => h.action === "specimen.processing"));
    assert.ok(end.history.filter((h) => h.action === "report.release").length === 2);
    assert.deepEqual(
      new Set(end.reports.flatMap((r) => r.specimenIds)),
      new Set(["spec-1", end.specimens.find((s) => s.recollectOfId === "spec-1")!.id]),
      "report versions list both the rejected and replacement tubes for traceability",
    );
  });

  it("cannot re-reject the rejected tube after recollection is opened", () => {
    let s = seedOrderForRejectScenario();
    s = { ...s, ...rejectAndRecollect(s, "spec-1", "INSUFFICIENT") };
    assert.throws(() => rejectAndRecollect(s, "spec-1", "HAEMOLYSED"), /ILLEGAL_SPECIMEN_TRANSITION/);
    assert.ok(s.requests[0]!.newSpecimenId.startsWith("spec-r"));
  });
});