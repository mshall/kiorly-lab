import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzerView, serves, tatState } from "./control-tower";

const t0 = new Date("2027-01-10T08:00:00Z");
const at = (min: number) => new Date(t0.getTime() + min * 60_000);

describe("tatState", () => {
  it("has no state without a target, and never invents one", () => {
    assert.equal(tatState(at(500), t0, null).state, "NO_TARGET");
    assert.equal(tatState(at(500), t0, 0).state, "NO_TARGET");
    assert.equal(tatState(at(500), t0, undefined).remainingMinutes, null);
  });
  it("is on track, at risk from 80 percent, breached only past the target", () => {
    assert.equal(tatState(at(30), t0, 100).state, "ON_TRACK");
    assert.equal(tatState(at(80), t0, 100).state, "AT_RISK");
    assert.equal(tatState(at(100), t0, 100).state, "AT_RISK");
    assert.equal(tatState(at(101), t0, 100).state, "BREACHED");
    assert.equal(tatState(at(120), t0, 100).remainingMinutes, -20);
  });
  it("never reports negative elapsed time for a clock that runs behind", () => { assert.equal(tatState(at(-5), t0, 60).elapsedMinutes, 0); });
});

const ins = (id: string, o: Partial<{ active: boolean; sections: string[]; openQcBlocks: number; recentResults: number }> = {}) => ({ id, name: id, active: true, sections: ["CHEMISTRY"], openQcBlocks: 0, recentResults: 0, ...o });

describe("analyzerView", () => {
  it("suggests moving work to an eligible, available, lighter peer, and only ever as a proposal", () => {
    const r = analyzerView([ins("A", { recentResults: 100 }), ins("B", { recentResults: 10 })]);
    assert.equal(r.suggestions.length, 1);
    assert.deepEqual([r.suggestions[0].fromInstrumentId, r.suggestions[0].toInstrumentId, r.suggestions[0].requiresApproval], ["A", "B", true]);
  });
  it("never routes to a peer that does not serve the section (eligibility beats throughput)", () => {
    const r = analyzerView([ins("A", { recentResults: 100 }), ins("B", { sections: ["HEMATOLOGY"], recentResults: 0 })]);
    assert.equal(r.suggestions.length, 0);
    assert.equal(serves(ins("B", { sections: ["HEMATOLOGY"] }), "CHEMISTRY"), false);
    assert.equal(serves(ins("C", { sections: [] }), "CHEMISTRY"), true);
  });
  it("never routes to an instrument with an open QC block or one that is inactive, and says why it is unavailable", () => {
    const r = analyzerView([ins("A", { recentResults: 100 }), ins("B", { openQcBlocks: 1 }), ins("C", { active: false })]);
    assert.equal(r.suggestions.length, 0);
    assert.deepEqual(r.instruments.map((i) => i.unavailableBecause), [null, "OPEN_QC_BLOCK", "INACTIVE"]);
  });
  it("stays quiet when the gap is small, so a busy day is not read as a problem", () => {
    assert.equal(analyzerView([ins("A", { recentResults: 25 }), ins("B", { recentResults: 10 })]).suggestions.length, 0);
    assert.equal(analyzerView([ins("A", { recentResults: 120 }), ins("B", { recentResults: 100 })]).suggestions.length, 0);
  });
  it("picks the lightest of several eligible peers", () => {
    const r = analyzerView([ins("A", { recentResults: 100 }), ins("B", { recentResults: 30 }), ins("C", { recentResults: 5 })]);
    assert.equal(r.suggestions[0].toInstrumentId, "C");
  });
});
