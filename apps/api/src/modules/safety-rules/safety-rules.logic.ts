import { z } from "zod";
import type { StaffRole } from "../../generated/prisma/client";
import { SIGNATORY_ROLES } from "../../auth/rbac";

/**
 * E22 (contract platform/engines/safety-rules.ts, adopted for the Lab): a clinical safety rule fires only from an APPROVED version; approval needs a different
 * person (maker-checker) who holds a clinical role. Pure rules here, persistence and routes in safety-rules.service.ts.
 */
export type RuleKind = "CRITICAL_VALUE" | "DELTA_CHECK";
export type RuleState = "DRAFT" | "APPROVED" | "RETIRED" | "REJECTED" | "WITHDRAWN";
const num = z.coerce.number().finite();
export const CriticalPayload = z.object({ criticalLow: num.nullable().optional(), criticalHigh: num.nullable().optional(), ackWithinMinutes: z.number().int().min(1).max(1440) }).strict()
  .refine((p) => p.criticalLow != null || p.criticalHigh != null, { message: "CRITICAL_LIMIT_REQUIRED" })
  .refine((p) => p.criticalLow == null || p.criticalHigh == null || p.criticalLow < p.criticalHigh, { message: "CRITICAL_RANGE_INVALID" });
export const DeltaPayload = z.object({ maxDeltaPercent: num.positive().max(10_000).nullable().optional(), maxDeltaAbsolute: num.positive().nullable().optional(), deltaWindowDays: z.number().int().min(1).max(3650).nullable().optional() }).strict();
export const payloadSchema = (kind: RuleKind) => (kind === "CRITICAL_VALUE" ? CriticalPayload : DeltaPayload);

/** Canonical payload: only the keys of the kind, missing = null, so two drafts with the same content compare equal. */
export function canonicalPayload(kind: RuleKind, p: Record<string, unknown>): Record<string, number | null> {
  const keys = kind === "CRITICAL_VALUE" ? ["criticalLow", "criticalHigh", "ackWithinMinutes"] : ["maxDeltaPercent", "maxDeltaAbsolute", "deltaWindowDays"];
  return Object.fromEntries(keys.map((k) => [k, p[k] == null ? null : Number(p[k])]));
}
export const samePayload = (a: Record<string, number | null>, b: Record<string, number | null>) => Object.keys(a).every((k) => a[k] === b[k]) && Object.keys(b).every((k) => a[k] === b[k]);

export type ApprovalVerdict = { ok: true } | { ok: false; code: "RULE_NOT_DRAFT" | "AUTHOR_CANNOT_APPROVE" | "APPROVER_NOT_CLINICAL" | "APPROVER_LICENCE_EXPIRED" };
export function canApprove(rule: { state: string; authorId: string }, approver: { id: string; role: StaffRole; licenceExpired: boolean }): ApprovalVerdict {
  if (rule.state !== "DRAFT") return { ok: false, code: "RULE_NOT_DRAFT" };
  if (!SIGNATORY_ROLES.includes(approver.role)) return { ok: false, code: "APPROVER_NOT_CLINICAL" };
  if (approver.licenceExpired) return { ok: false, code: "APPROVER_LICENCE_EXPIRED" };
  if (approver.id === rule.authorId) return { ok: false, code: "AUTHOR_CANNOT_APPROVE" };
  return { ok: true };
}
