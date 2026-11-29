import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ucumFor } from "./ucum";

describe("UCUM allow-list", () => {
  it("maps common units and spelling variants", () => {
    assert.equal(ucumFor("mg/dL"), "mg/dL");
    assert.equal(ucumFor("MG/DL"), "mg/dL");
    assert.equal(ucumFor("x10^3/µL"), "10*3/uL");
    assert.equal(ucumFor("IU/L"), "[IU]/L");
    assert.equal(ucumFor(" mmol / L "), "mmol/L");
    assert.equal(ucumFor("%"), "%");
  });
  it("never guesses: unknown or empty has no ucum unit", () => {
    for (const u of ["parsecs", "mg/ddL", "", null, undefined]) assert.equal(ucumFor(u as string | null | undefined), undefined);
  });
});
