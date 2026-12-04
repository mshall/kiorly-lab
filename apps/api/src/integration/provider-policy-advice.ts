/**
 * E09 composition adapter for Lab Connect (ADR-109). Advice only —
 * never approves credentials or flips LIVE; FIXTURE never straight-through.
 */
import { providerOnboarding } from "@kiorex/engines";

export function labProviderPolicy(input: {
  marketCode?: string | null;
  connectStatus: string;
  agreementsSigned?: boolean;
  licenceDocument?: boolean;
}) {
  const pack = providerOnboarding.EGYPT_POLICY_PACK_V1;
  const marketplaceIntent = ["REQUESTED", "CHANGES_REQUESTED", "APPROVED", "PAUSED", "LIVE"].includes(input.connectStatus.toUpperCase());
  const operatingMode: providerOnboarding.OperatingMode = marketplaceIntent ? "KIOREX_MARKETPLACE" : "KIORLY_STANDALONE";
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
