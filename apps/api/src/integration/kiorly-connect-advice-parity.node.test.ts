import { OPERATING_MODE_MARKETPLACE, OPERATING_MODE_STANDALONE } from "../common/contract-wire";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { providerOnboarding } from "@kiorly/engines";
import { labConnectAdvice } from "./kiorly-connect.service";

/**
 * OB-28 parity: Lab Connect advice moved from the Lab's own adapter (integration/provider-policy-advice.ts, deleted) to providerOnboarding.adviceFor.
 * `formerLabProviderPolicy` is that adapter as it was (frozen copy, test only, on the same engine policy pack). Over every connect status x agreements x
 * licence document x market (108 inputs) the advice is the same: every field equal, credentials equal in order (the page lists them), documents the same
 * set (only their order differs; the page does not show them), and policyVersion names the same 1.1.0 pack in the engine's resolved form. The director
 * licence (lab_director_licence, N-5) arrives with the engine's Egypt pack in 0.14.0 for both, not with this move.
 */
function formerLabProviderPolicy(input: {
  marketCode?: string | null;
  connectStatus: string;
  agreementsSigned?: boolean;
  licenceDocument?: boolean;
}) {
  const pack = providerOnboarding.EGYPT_POLICY_PACK_V1;
  const marketplaceIntent = ["REQUESTED", "CHANGES_REQUESTED", "APPROVED", "PAUSED", "LIVE"].includes(input.connectStatus.toUpperCase());
  const operatingMode: providerOnboarding.OperatingMode = marketplaceIntent ? OPERATING_MODE_MARKETPLACE : OPERATING_MODE_STANDALONE;
  const organizationType: providerOnboarding.OrganizationType = "SINGLE_BRANCH";
  const req = providerOnboarding.requirementsFor(pack, { verticals: ["LAB"], organizationType, operatingMode });
  const draft = providerOnboarding.seedRequiredTasks(
    {
      applicationId: "lab-connect",
      countryCode: (input.marketCode ?? "EG").toUpperCase().slice(0, 2) || "EG",
      verticals: ["LAB"],
      organizationType,
      operatingMode,
      status: "CONFIGURATION_IN_PROGRESS",
      verificationMode: "FIXTURE",
      tasks: input.licenceDocument ? { lab_licence: "SUBMITTED", moh_facility: "SUBMITTED" } : {},
      riskSignals: [],
      agreementsSigned: Boolean(input.agreementsSigned),
      subscriptionReady: true,
      payReady: false,
      workspaceProvisioned: true,
      marketplaceEligible: marketplaceIntent,
      policyVersion: pack.version,
    },
    pack,
  );
  const risk = providerOnboarding.assessRisk(draft, pack);
  return {
    policyVersion: pack.version,
    countryCode: pack.countryCode,
    vertical: "LAB" as const,
    operatingMode,
    organizationType,
    documents: req.documents.map((d) => ({ key: d.key, kind: d.kind, required: d.required })),
    credentials: req.credentials.map((c) => ({ key: c.key, kind: c.kind, required: c.required, ...(c.registry ? { registry: c.registry } : {}) })),
    activationGates: providerOnboarding.activationGates(draft, risk),
    risk,
    straightThroughEligible: providerOnboarding.straightThroughEligible(draft, pack),
    productionVerificationRequired: true as const,
    governmentRegistryIntegration: "AWAITING_HUMAN_CONFIRMATION" as const,
  };
}


const STATUSES = ["NOT_CONNECTED", "DRAFT", "REQUESTED", "CHANGES_REQUESTED", "APPROVED", "PAUSED", "LIVE", "REJECTED", "requested"];
const byKey = (xs: Array<{ key: string }>) => [...xs].sort((a, b) => a.key.localeCompare(b.key));

describe("OB-28 parity: adviceFor gives the same Lab advice as the former adapter", () => {
  it("108 inputs: every field equal; documents the same set; the same 1.1.0 policy pack", () => {
    let n = 0;
    for (const connectStatus of STATUSES) for (const agreementsSigned of [false, true]) for (const licenceDocument of [false, true]) for (const marketCode of ["EG", "eg", null]) {
      const input = { marketCode, connectStatus, agreementsSigned, licenceDocument };
      const before = formerLabProviderPolicy(input);
      const after = labConnectAdvice(input);
      const label = JSON.stringify(input);
      for (const k of Object.keys(before) as Array<keyof typeof before>) {
        if (k === "documents" || k === "policyVersion") continue;
        assert.deepEqual(after[k as keyof typeof after], before[k], `${label}: ${k}`);
      }
      assert.deepEqual(byKey(after.documents), byKey(before.documents), `${label}: documents`);
      const version = /(\d+\.\d+\.\d+)$/.exec(before.policyVersion)?.[1];
      assert.ok(version && after.policyVersion.split("+").every((layer) => layer.endsWith(`@${version}`)), `${label}: ${after.policyVersion} vs ${before.policyVersion}`);
      assert.match(after.policyVersion, /(^|\+)EG\/LAB\//, `${label}: the Lab layer of the Egypt pack`);
      n++;
    }
    assert.equal(n, STATUSES.length * 2 * 2 * 3); // 108
  });
  it("the director licence is in the engine's Egypt pack for a lab (both sides), required", () => {
    const req = providerOnboarding.requirementsFor(providerOnboarding.EGYPT_POLICY_PACK_V1, { verticals: ["LAB"], organizationType: "SINGLE_BRANCH", operatingMode: OPERATING_MODE_MARKETPLACE });
    assert.ok(req.credentials.some((c) => c.key === "lab_director_licence" && c.required));
  });
});
