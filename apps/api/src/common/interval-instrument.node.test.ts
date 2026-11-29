import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickInterval } from "./clinical-flags";

describe("reference interval with an instrument dimension (ADR-082)", () => {
  const base = { ageMinDays: 0, ageMaxDays: null, sex: null, version: 1, condition: null, effectiveFrom: new Date("2026-01-01"), effectiveTo: null };
  const general = { ...base, id: "gen", instrumentId: null };
  const a = { ...base, id: "inst-a", instrumentId: "A" };
  it("an interval of the instrument wins over the general one", () => assert.equal(pickInterval([general, a], "F", 9000, new Date("2026-06-01"), [], "A")?.id, "inst-a"));
  it("an interval of another instrument never applies; the general one covers the rest", () => {
    assert.equal(pickInterval([general, a], "F", 9000, new Date("2026-06-01"), [], "B")?.id, "gen");
    assert.equal(pickInterval([a], "F", 9000, new Date("2026-06-01"), [], "B"), null);
    assert.equal(pickInterval([a], "F", 9000, new Date("2026-06-01")), null, "no instrument given");
  });
  it("without any instrument-specific interval nothing changes", () => assert.equal(pickInterval([general], "F", 9000, new Date("2026-06-01"))?.id, "gen"));
});
