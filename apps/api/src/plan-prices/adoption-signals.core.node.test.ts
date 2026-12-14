import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembleLabAdoptionSnapshot } from "./adoption-signals.core";

describe("CLOSE-020 lab adoption-signals.core", () => {
  it("emits LAB_RESULT_RELEASED rows", () => {
    const snap = assembleLabAdoptionSnapshot({
      market: "eg",
      windowDays: 30,
      rows: [{ orgId: "lab1", workflowsInWindow: 5, firstAt: new Date("2026-11-01T00:00:00Z"), lastAt: new Date("2026-12-01T00:00:00Z") }],
    });
    assert.equal(snap.market, "EG");
    assert.equal(snap.signals[0]?.vertical, "LAB");
  });
});