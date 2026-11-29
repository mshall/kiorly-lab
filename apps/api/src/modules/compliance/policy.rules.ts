import type { Db } from "../../common/db";

export interface ActiveRule { kind: string; subjectKey: string; value: Record<string, unknown> }

/** Active rules of one kind for a market at `at`: ACTIVE status, inside the dates, and a retiring version ({retired:true}) counts as no rule. */
export async function activeRules(db: Db, orgId: string, marketCode: string, kind: "RESTRICTED_TEST" | "HOME_COLLECTION_ALLOWED" | "RETENTION" | "CRITICAL_WINDOW", at = new Date()): Promise<ActiveRule[]> {
  const rows = await db.policyRule.findMany({ where: { orgId, marketCode, kind, status: "ACTIVE", effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] }, orderBy: { version: "desc" } });
  const seen = new Set<string>(); const out: ActiveRule[] = [];
  for (const r of rows) {
    if (seen.has(r.subjectKey)) continue; // newest version of each subject wins
    seen.add(r.subjectKey);
    const v = (r.value ?? {}) as Record<string, unknown>;
    if (v.retired === true) continue;
    out.push({ kind: r.kind, subjectKey: r.subjectKey, value: v });
  }
  return out;
}

export class PolicyViolation extends Error { constructor(public readonly code: string, public readonly tests: string[]) { super(code); } }

/**
 * Order-time policy (D-L02 fail-safe defaults). RESTRICTED_TEST: a patient-initiated order (marketplace or walk-in without a referral) for a restricted test is refused;
 * a referral (doctor name or reference, directory referrer, electronic order) lifts it. HOME_COLLECTION_ALLOWED: once a lab has any such rule, home collection is
 * allowed only for the listed tests. With no rules nothing changes (documented: the stricter "marked eligible only" default needs the founder's D-L02 answer).
 */
export async function assertOrderPolicy(db: Db, i: { orgId: string; marketCode: string; source: string; testCodes: string[]; hasReferral: boolean; collectionType: "IN_LAB" | "HOME" | "NURSE_VISIT" }) {
  if (["KIORLY_CLINIC", "REFERRING_DOCTOR", "KIORLY_NURSE", "ELECTRONIC_LAB_ORDER"].includes(i.source) === false && !i.hasReferral) {
    const restricted = new Set((await activeRules(db, i.orgId, i.marketCode, "RESTRICTED_TEST")).filter((r) => r.value.requiresReferral !== false).map((r) => r.subjectKey.toUpperCase()));
    const hit = i.testCodes.filter((c) => restricted.has(c.toUpperCase()));
    if (hit.length) throw new PolicyViolation("RESTRICTED_TEST_NEEDS_REFERRAL", hit);
  }
  if (i.collectionType === "HOME") {
    const allowed = (await activeRules(db, i.orgId, i.marketCode, "HOME_COLLECTION_ALLOWED")).filter((r) => r.value.allowed !== false);
    if (allowed.length) {
      const ok = new Set(allowed.map((r) => r.subjectKey.toUpperCase()));
      const bad = i.testCodes.filter((c) => !ok.has(c.toUpperCase()));
      if (bad.length) throw new PolicyViolation("TEST_NOT_ELIGIBLE_FOR_HOME_COLLECTION", bad);
    }
  }
}

/** Upper bound for a critical acknowledgement window from an active CRITICAL_WINDOW rule (subject "ALL"), else null. */
export async function criticalWindowCap(db: Db, orgId: string, marketCode: string, at = new Date()): Promise<number | null> {
  const r = (await activeRules(db, orgId, marketCode, "CRITICAL_WINDOW", at)).find((x) => x.subjectKey === "ALL");
  const m = r ? Number(r.value.maxAckMinutes) : NaN;
  return Number.isFinite(m) && m >= 1 ? m : null;
}

/** Retention days from an active RETENTION rule (subject SPECIMEN or REPORT). null = no rule: keep everything (D-L02 default). */
export async function retentionDays(db: Db, orgId: string, marketCode: string, subject: "SPECIMEN" | "REPORT", at = new Date()): Promise<number | null> {
  const r = (await activeRules(db, orgId, marketCode, "RETENTION", at)).find((x) => x.subjectKey === subject);
  const n = r ? Number(r.value.days) : NaN;
  return Number.isFinite(n) && n >= 1 ? n : null;
}
