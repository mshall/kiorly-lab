import { OPERATING_MODE_MARKETPLACE, OPERATING_MODE_STANDALONE } from "../common/contract-wire";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { labConnectAdvice } from "./kiorly-connect.service";

describe("Lab Connect provider policy advice (engines providerOnboarding.adviceFor)", () => {
  it("fixture verification never grants marketplace activation, even with every document in and agreements signed", () => {
    const p = labConnectAdvice({ marketCode: "EG", connectStatus: "REQUESTED", agreementsSigned: true, licenceDocument: true });
    assert.equal(p.vertical, "LAB"); assert.equal(p.operatingMode, OPERATING_MODE_MARKETPLACE);
    assert.equal(p.straightThroughEligible, false);
    assert.equal(p.activationGates.marketplaceParticipation, false);
    assert.equal(p.productionVerificationRequired, true);
    assert.ok(p.documents.some((d) => d.key === "lab_licence"));
  });
  it("a lab also needs the lab director's professional licence (N-5, counsel review pending)", () => {
    const p = labConnectAdvice({ connectStatus: "REQUESTED" });
    assert.ok(p.credentials.some((c) => c.key === "lab_director_licence" && c.required), JSON.stringify(p.credentials));
  });
  it("a lab that never asked to list is advised as standalone; the market defaults to Egypt", () => {
    const p = labConnectAdvice({ connectStatus: "NOT_CONNECTED", marketCode: null });
    assert.equal(p.operatingMode, OPERATING_MODE_STANDALONE); assert.equal(p.countryCode, "EG");
    assert.equal(p.activationGates.marketplaceParticipation, false);
  });
});
