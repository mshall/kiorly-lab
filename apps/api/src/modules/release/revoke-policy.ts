/** ADR-080: who may revoke a signed report and how. Pure, so the rule is testable without a database. */
export type RevokeApprovalSetting = "REQUIRE_SECOND_SIGNATORY" | "SINGLE_SIGNATORY" | null;
export type RevokeMode = "TWO_PERSON" | "SINGLE";
export interface RevokePolicy {
  mode: RevokeMode;
  /** True when one signatory revokes alone although a second person could have approved, or because none exists. Stored on the verification row. */
  exception: boolean;
  exceptionCode: "SINGLE_SIGNATORY_LAB" | "NO_SECOND_SIGNATORY" | "POLICY_SINGLE_CHOSEN" | null;
}

/**
 * Default (setting null): two-person when the lab has two or more active signatories, otherwise single with a recorded exception.
 * REQUIRE_SECOND_SIGNATORY with fewer than two signatories degrades to single with an exception rather than making a wrong-patient report irrevocable.
 * SINGLE_SIGNATORY is an explicit choice by the owner or director and is flagged whenever a second person existed.
 */
export function resolveRevokePolicy(setting: RevokeApprovalSetting, activeSignatories: number): RevokePolicy {
  const two = activeSignatories >= 2;
  if (setting === "SINGLE_SIGNATORY") return { mode: "SINGLE", exception: two, exceptionCode: two ? "POLICY_SINGLE_CHOSEN" : "SINGLE_SIGNATORY_LAB" };
  if (two) return { mode: "TWO_PERSON", exception: false, exceptionCode: null };
  return { mode: "SINGLE", exception: true, exceptionCode: setting === "REQUIRE_SECOND_SIGNATORY" ? "NO_SECOND_SIGNATORY" : "SINGLE_SIGNATORY_LAB" };
}
