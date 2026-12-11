import type { FacilityState } from "../../generated/prisma/client";
import { effectiveFacilityState } from "./facility-state";

/** Body of `POST /lab/facility-records` on Kiorex (contracts 1.18.0, schema LabFacilityRecordPost). Verification facts only: never licence documents, director names or evidence references. */
export interface FacilityRecordBody {
  labId: string; name?: string; verification: "NOT_VERIFIED" | "VERIFIED" | "EXPIRED" | "REVOKED";
  licenceNo?: string; accreditationBody?: string; accreditationScope?: string[]; accreditationValidUntil?: string; verifiedAt?: string;
}
export interface VerificationInput { state: FacilityState; licenceNo: string | null; licenceExpiresAt: Date | null; validUntil: Date | null; decidedAt: Date | null }
export interface AccreditationInput { status: string; body: string; expiresAt: Date; testCodes: string[]; scope: string; labId: string | null }

/** Only VERIFIED, EXPIRED and REVOKED travel as such; every other state (pending, under review, rejected, suspended) is shown as NOT_VERIFIED, which is also what a patient sees. */
export function marketplaceVerification(eff: FacilityState): FacilityRecordBody["verification"] {
  return eff === "VERIFIED" ? "VERIFIED" : eff === "EXPIRED" ? "EXPIRED" : eff === "REVOKED" ? "REVOKED" : "NOT_VERIFIED";
}

/**
 * The record for one lab branch: the branch-specific verification when there is one, else the organisation's. An accreditation is named only when its evidence was
 * verified by the platform, it has not expired, it covers this branch (FACILITY, or BRANCH for this lab), and the facility itself is VERIFIED. The latest-expiring such certificate wins.
 */
export function buildFacilityRecord(lab: { id: string; name: string }, ver: VerificationInput | null, accs: AccreditationInput[], now = new Date()): FacilityRecordBody {
  const base: FacilityRecordBody = { labId: lab.id, name: lab.name.slice(0, 200), verification: "NOT_VERIFIED" };
  if (!ver) return base;
  const eff = effectiveFacilityState(ver, now);
  const out: FacilityRecordBody = { ...base, verification: marketplaceVerification(eff), ...(ver.licenceNo ? { licenceNo: ver.licenceNo.slice(0, 80) } : {}), ...(eff === "VERIFIED" && ver.decidedAt ? { verifiedAt: ver.decidedAt.toISOString() } : {}) };
  if (eff !== "VERIFIED") return out;
  const ok = accs.filter((a) => a.status === "EVIDENCE_VERIFIED" && a.expiresAt > now && (a.scope === "FACILITY" || (a.scope === "BRANCH" && a.labId === lab.id))).sort((x, y) => y.expiresAt.getTime() - x.expiresAt.getTime())[0];
  if (!ok) return out;
  const scope = [...new Set(ok.testCodes)].slice(0, 500);
  return { ...out, accreditationBody: ok.body.slice(0, 120), accreditationValidUntil: ok.expiresAt.toISOString(), ...(scope.length ? { accreditationScope: scope } : {}) };
}
