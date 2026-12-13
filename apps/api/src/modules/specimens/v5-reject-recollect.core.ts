/**
 * V5 P1 lab reject → recollection (synthetic, flags OFF).
 * The rejected specimen stays REJECTED; a new PENDING_COLLECTION specimen is linked via recollectOfId.
 * Collecting the replacement closes the request. The rejected row never returns to PENDING_COLLECTION.
 */
import { nextSpecimenStatus, type SpecimenAction } from "./specimen-state";
import type { SpecimenStatus } from "../../generated/prisma/client";

export type RejectionReason = "HAEMOLYSED" | "MISLABELLED" | "INSUFFICIENT" | "WRONG_CONTAINER" | "CLOTTED";

export interface SyntheticSpecimen {
  id: string;
  status: SpecimenStatus;
  accession: string;
  orderId: string;
  recollectOfId: string | null;
  rejectionReason: RejectionReason | null;
}

export interface RecollectionRequest {
  id: string;
  rejectedSpecimenId: string;
  newSpecimenId: string;
  reason: RejectionReason;
  status: "REQUESTED" | "COLLECTED" | "CANCELLED";
}

export interface LabFixture {
  specimens: SyntheticSpecimen[];
  requests: RecollectionRequest[];
  seq: number;
}

export function rejectAndRecollect(
  state: LabFixture,
  specimenId: string,
  reason: RejectionReason,
): LabFixture {
  const sp = state.specimens.find((s) => s.id === specimenId);
  if (!sp) throw Object.assign(new Error("SPECIMEN_NOT_FOUND"), { code: "SPECIMEN_NOT_FOUND" });
  const next = nextSpecimenStatus(sp.status, "reject" as SpecimenAction);
  if (!next) throw Object.assign(new Error("ILLEGAL_SPECIMEN_TRANSITION"), { code: "ILLEGAL_SPECIMEN_TRANSITION", from: sp.status });
  const seq = state.seq + 1;
  const replacement: SyntheticSpecimen = {
    id: `spec-r${seq}`,
    status: "PENDING_COLLECTION",
    accession: `RC-${seq}`,
    orderId: sp.orderId,
    recollectOfId: sp.id,
    rejectionReason: null,
  };
  const request: RecollectionRequest = {
    id: `rc-${seq}`,
    rejectedSpecimenId: sp.id,
    newSpecimenId: replacement.id,
    reason,
    status: "REQUESTED",
  };
  return {
    seq,
    specimens: state.specimens.map((s) => (s.id === sp.id ? { ...s, status: next, rejectionReason: reason } : s)).concat(replacement),
    requests: [...state.requests, request],
  };
}

export function collectReplacement(state: LabFixture, requestId: string): LabFixture {
  const rc = state.requests.find((r) => r.id === requestId);
  if (!rc) throw Object.assign(new Error("RECOLLECTION_NOT_FOUND"), { code: "RECOLLECTION_NOT_FOUND" });
  if (rc.status !== "REQUESTED") throw Object.assign(new Error("RECOLLECTION_NOT_OPEN"), { code: "RECOLLECTION_NOT_OPEN" });
  const collected = nextSpecimenStatus("PENDING_COLLECTION", "collect");
  if (collected !== "COLLECTED") throw new Error("STATE");
  return {
    ...state,
    specimens: state.specimens.map((s) => (s.id === rc.newSpecimenId ? { ...s, status: collected } : s)),
    requests: state.requests.map((r) => (r.id === requestId ? { ...r, status: "COLLECTED" } : r)),
  };
}

export function seedReceived(orderId = "ord-1"): LabFixture {
  return {
    seq: 1,
    specimens: [
      {
        id: "spec-1",
        status: "RECEIVED",
        accession: "ACC-1",
        orderId,
        recollectOfId: null,
        rejectionReason: null,
      },
    ],
    requests: [],
  };
}
