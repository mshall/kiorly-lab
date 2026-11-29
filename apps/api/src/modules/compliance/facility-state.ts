import type { FacilityState } from "../../generated/prisma/client";

export type FacilityAction = "SUBMIT" | "APPROVE" | "REJECT" | "SUSPEND" | "REINSTATE" | "REVOKE" | "EXPIRE";
const T: Record<FacilityState, Partial<Record<FacilityAction, FacilityState>>> = {
  PENDING: { SUBMIT: "UNDER_REVIEW" },
  UNDER_REVIEW: { APPROVE: "VERIFIED", REJECT: "REJECTED" },
  REJECTED: { SUBMIT: "UNDER_REVIEW" },
  VERIFIED: { SUSPEND: "SUSPENDED", REVOKE: "REVOKED", EXPIRE: "EXPIRED" },
  SUSPENDED: { REINSTATE: "UNDER_REVIEW", REVOKE: "REVOKED" },
  EXPIRED: { SUBMIT: "UNDER_REVIEW", REVOKE: "REVOKED" },
  REVOKED: {},
};
/** The state machine of L-P0-2. A suspended facility returns to review, never straight to VERIFIED; REVOKED is final. */
export const nextFacilityState = (from: FacilityState, a: FacilityAction): FacilityState | null => T[from][a] ?? null;
/** States in which a facility may not take marketplace business. */
export const BLOCKING_STATES: readonly FacilityState[] = ["SUSPENDED", "EXPIRED", "REVOKED"];

export interface VerificationTimes { state: FacilityState; licenceExpiresAt: Date | null; validUntil: Date | null }
/** What the world may be told now: a stored VERIFIED whose licence or approval has run out is EXPIRED, whether or not the sweep has run yet. */
export function effectiveFacilityState(v: VerificationTimes, now = new Date()): FacilityState {
  if (v.state !== "VERIFIED") return v.state;
  if ((v.licenceExpiresAt && v.licenceExpiresAt < now) || (v.validUntil && v.validUntil < now)) return "EXPIRED";
  return "VERIFIED";
}
/** Label for the public/marketplace side: only VERIFIED is a badge; everything else is shown as not verified. */
export const facilityBadge = (eff: FacilityState): "VERIFIED" | null => (eff === "VERIFIED" ? "VERIFIED" : null);

export function accreditationDisplay(a: { status: string; expiresAt: Date }, now = new Date()): "ACCREDITED_EVIDENCE_VERIFIED" | "EXPIRED" | "CLAIMED_BY_THE_LAB" | "REJECTED" {
  if (a.status === "REJECTED") return "REJECTED";
  if (a.expiresAt < now) return "EXPIRED";
  return a.status === "EVIDENCE_VERIFIED" ? "ACCREDITED_EVIDENCE_VERIFIED" : "CLAIMED_BY_THE_LAB";
}
