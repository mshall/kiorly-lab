/**
 * Enterprise depth §28 (synthetic, flags OFF): rejected specimen → linked replacement →
 * preserved chain → released report v1 → corrected result → released report v2 with version history.
 * Composes {@link v5-reject-recollect.core} with minimal result/report state — no Prisma, no clinical thresholds.
 */
import { nextSpecimenStatus, type SpecimenAction } from "./specimen-state";
import type { SpecimenStatus } from "../../generated/prisma/client";
import {
  collectReplacement,
  rejectAndRecollect,
  type LabFixture,
  type SyntheticSpecimen,
  seedReceived,
} from "./v5-reject-recollect.core";

export type ResultStatus = "ENTERED" | "MEDICAL_VALIDATED" | "RELEASED" | "SUPERSEDED";
export type ReportStatus = "SIGNED" | "RELEASED";

export interface SyntheticResult {
  id: string;
  specimenId: string;
  testCode: string;
  value: number;
  status: ResultStatus;
  supersedesResultId: string | null;
  correctionReason: string | null;
  releasedReportVersionId: string | null;
}

export interface SyntheticReportVersion {
  id: string;
  orderId: string;
  version: number;
  supersedesId: string | null;
  correctionReason: string | null;
  status: ReportStatus;
  /** Specimens whose results were sealed in this version (rejected rows stay listed for traceability). */
  specimenIds: string[];
}

export interface HistoryEvent {
  action: string;
  entityType: string;
  entityId: string;
  meta?: Record<string, string | number | boolean | null>;
}

export interface LabOrderFixture extends LabFixture {
  orderId: string;
  results: SyntheticResult[];
  reports: SyntheticReportVersion[];
  history: HistoryEvent[];
  resultSeq: number;
  reportSeq: number;
}

export function seedOrderForRejectScenario(orderId = "ord-ent-1"): LabOrderFixture {
  const base = seedReceived(orderId);
  return { ...base, orderId, results: [], reports: [], history: [], resultSeq: 0, reportSeq: 0 };
}

function advanceSpecimen(sp: SyntheticSpecimen, action: SpecimenAction): SyntheticSpecimen {
  const next = nextSpecimenStatus(sp.status, action);
  if (!next) throw Object.assign(new Error("ILLEGAL_SPECIMEN_TRANSITION"), { code: "ILLEGAL_SPECIMEN_TRANSITION", from: sp.status, action });
  return { ...sp, status: next };
}

function pushHistory(state: LabOrderFixture, ev: HistoryEvent): LabOrderFixture {
  return { ...state, history: [...state.history, ev] };
}

/** After recollection is collected: receive and process the replacement tube (rejected row untouched). */
export function receiveAndProcessReplacement(state: LabOrderFixture, replacementSpecimenId: string): LabOrderFixture {
  const sp = state.specimens.find((s) => s.id === replacementSpecimenId);
  if (!sp) throw Object.assign(new Error("SPECIMEN_NOT_FOUND"), { code: "SPECIMEN_NOT_FOUND" });
  if (sp.recollectOfId === null) throw Object.assign(new Error("NOT_REPLACEMENT"), { code: "NOT_REPLACEMENT" });
  let next = advanceSpecimen(sp, "receive");
  next = advanceSpecimen(next, "process");
  return pushHistory(
    {
      ...state,
      specimens: state.specimens.map((s) => (s.id === replacementSpecimenId ? next : s)),
    },
    { action: "specimen.processing", entityType: "Specimen", entityId: replacementSpecimenId, meta: { recollectOfId: sp.recollectOfId } },
  );
}

export function enterAndValidateResult(
  state: LabOrderFixture,
  specimenId: string,
  testCode: string,
  value: number,
): LabOrderFixture {
  const sp = state.specimens.find((s) => s.id === specimenId);
  if (!sp || sp.status !== "PROCESSING") throw Object.assign(new Error("NOT_ANALYZABLE"), { code: "NOT_ANALYZABLE" });
  const seq = state.resultSeq + 1;
  const result: SyntheticResult = {
    id: `res-${seq}`,
    specimenId,
    testCode,
    value,
    status: "MEDICAL_VALIDATED",
    supersedesResultId: null,
    correctionReason: null,
    releasedReportVersionId: null,
  };
  return pushHistory(
    { ...state, resultSeq: seq, results: [...state.results, result] },
    { action: "result.validated", entityType: "Result", entityId: result.id, meta: { testCode, value } },
  );
}

function signReportVersion(state: LabOrderFixture, orderId: string, opts: { corrected: boolean; correctionReason: string | null }): LabOrderFixture {
  const prev = [...state.reports].filter((r) => r.orderId === orderId).sort((a, b) => b.version - a.version)[0];
  const version = prev ? prev.version + 1 : 1;
  const seq = state.reportSeq + 1;
  const validated = state.results.filter((r) => r.status === "MEDICAL_VALIDATED" && r.releasedReportVersionId === null);
  if (!validated.length) throw Object.assign(new Error("NO_CHANGES_TO_REPORT"), { code: "NO_CHANGES_TO_REPORT" });
  if (opts.corrected && !opts.correctionReason?.trim()) throw Object.assign(new Error("REASON_REQUIRED"), { code: "REASON_REQUIRED" });
  const row: SyntheticReportVersion = {
    id: `rp-${seq}`,
    orderId,
    version,
    supersedesId: prev?.id ?? null,
    correctionReason: opts.correctionReason,
    status: "SIGNED",
    specimenIds: [...new Set(state.specimens.map((s) => s.id))],
  };
  return pushHistory(
    { ...state, reportSeq: seq, reports: [...state.reports, row] },
    { action: "report.sign", entityType: "ReportVersion", entityId: row.id, meta: { version, corrected: opts.corrected } },
  );
}

export function releaseReportVersion(state: LabOrderFixture, reportId: string): LabOrderFixture {
  const rv = state.reports.find((r) => r.id === reportId);
  if (!rv) throw Object.assign(new Error("REPORT_NOT_FOUND"), { code: "REPORT_NOT_FOUND" });
  if (rv.status !== "SIGNED") throw Object.assign(new Error("NOT_SIGNED"), { code: "NOT_SIGNED" });
  const toRelease = state.results.filter((r) => r.status === "MEDICAL_VALIDATED" && !r.releasedReportVersionId);
  const nowReleased = state.results.map((r) =>
    toRelease.some((x) => x.id === r.id) ? { ...r, status: "RELEASED" as ResultStatus, releasedReportVersionId: reportId } : r,
  );
  const reports = state.reports.map((r) => (r.id === reportId ? { ...r, status: "RELEASED" as ReportStatus } : r));
  return pushHistory(
    { ...state, results: nowReleased, reports },
    { action: "report.release", entityType: "ReportVersion", entityId: reportId, meta: { version: rv.version } },
  );
}

export function correctValidatedResult(state: LabOrderFixture, resultId: string, newValue: number, reason: string): LabOrderFixture {
  if (!reason.trim()) throw Object.assign(new Error("REASON_REQUIRED"), { code: "REASON_REQUIRED" });
  const original = state.results.find((r) => r.id === resultId);
  if (!original || original.status !== "RELEASED") throw Object.assign(new Error("RERUN_NOT_ALLOWED"), { code: "RERUN_NOT_ALLOWED" });
  const seq = state.resultSeq + 1;
  const corrected: SyntheticResult = {
    id: `res-${seq}`,
    specimenId: original.specimenId,
    testCode: original.testCode,
    value: newValue,
    status: "MEDICAL_VALIDATED",
    supersedesResultId: original.id,
    correctionReason: reason,
    releasedReportVersionId: null,
  };
  const results = state.results.map((r) => (r.id === resultId ? { ...r, status: "SUPERSEDED" as ResultStatus } : r)).concat(corrected);
  return pushHistory(
    { ...state, resultSeq: seq, results },
    { action: "result.correct", entityType: "Result", entityId: corrected.id, meta: { from: original.value, to: newValue, reason } },
  );
}

/** End-to-end §28 scenario from a received specimen through correction release. */
export function runRejectToCorrectedReportScenario(
  state: LabOrderFixture = seedOrderForRejectScenario(),
  opts: { rejectReason?: "HAEMOLYSED"; firstValue?: number; correctedValue?: number; correctionReason?: string } = {},
): LabOrderFixture {
  const rejectReason = opts.rejectReason ?? "HAEMOLYSED";
  const firstValue = opts.firstValue ?? 95;
  const correctedValue = opts.correctedValue ?? 104;
  const correctionReason = opts.correctionReason ?? "transcription error (synthetic)";

  let s: LabOrderFixture = { ...state };
  const rejected = rejectAndRecollect(s, "spec-1", rejectReason);
  s = { ...s, ...rejected, orderId: s.orderId };
  const replacementId = s.requests[0]!.newSpecimenId;
  s = collectReplacement(s, s.requests[0]!.id) as LabOrderFixture;
  s = receiveAndProcessReplacement(s, replacementId);
  s = enterAndValidateResult(s, replacementId, "GLU", firstValue);
  s = signReportVersion(s, s.orderId, { corrected: false, correctionReason: null });
  const v1 = s.reports[s.reports.length - 1]!;
  s = releaseReportVersion(s, v1.id);
  const releasedResult = s.results.find((r) => r.releasedReportVersionId === v1.id)!;
  s = correctValidatedResult(s, releasedResult.id, correctedValue, correctionReason);
  s = signReportVersion(s, s.orderId, { corrected: true, correctionReason });
  const v2 = s.reports[s.reports.length - 1]!;
  s = releaseReportVersion(s, v2.id);
  return s;
}

export function reportVersionHistory(state: LabOrderFixture, orderId: string): SyntheticReportVersion[] {
  return state.reports.filter((r) => r.orderId === orderId).sort((a, b) => a.version - b.version);
}