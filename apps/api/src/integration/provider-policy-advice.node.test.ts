import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { labProviderPolicy } from "./provider-policy-advice";

describe("labProviderPolicy", () => {
  it("fixture mode never grants marketplace activation", () => {
    const p = labProviderPolicy({
      marketCode: "EG",
      connectStatus: "REQUESTED",
      agreementsSigned: true,
      licenceDocument: true,
    });
    assert.equal(p.vertical, "LAB");
    assert.equal(p.straightThroughEligible, false);
    assert.equal(p.activationGates.marketplaceParticipation, false);
    assert.ok(p.documents.some((d) => d.key === "lab_licence"));
  });
});
