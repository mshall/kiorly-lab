import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { signatoryLicenceExpired } from "../../auth/rbac";
import { AuditService } from "../../audit/audit.service";
import { appConfig } from "../../config/app-config";
import { PrismaService } from "../../prisma/prisma.service";
import { canApprove, canonicalPayload, payloadSchema, samePayload, type RuleKind } from "./safety-rules.logic";

const D = (x: unknown): number | null => (x == null ? null : Number(x));
const LEGACY_AUTHOR = "legacy-import";

/** E22 rule approval and versioning for the critical-value and delta-check rules. Everything here is inert unless LAB_SAFETY_RULE_APPROVAL=on. */
@Injectable()
export class SafetyRulesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  enabled() { return appConfig.safetyRuleApproval(); }
  private requireOn() { if (!this.enabled()) throw new ConflictException({ code: "SAFETY_RULE_APPROVAL_DISABLED", message: "rule approval is not switched on for this deployment" }); }

  /** The values that fire today for an analyte (what results.service reads), in the canonical payload shape. */
  private async effective(db: Prisma.TransactionClient | PrismaService, orgId: string, kind: RuleKind, analyteId: string) {
    if (kind === "CRITICAL_VALUE") {
      const r = await db.criticalRule.findFirst({ where: { orgId, analyteId, active: true } });
      return r ? canonicalPayload(kind, { criticalLow: D(r.criticalLow), criticalHigh: D(r.criticalHigh), ackWithinMinutes: r.ackWithinMinutes }) : null;
    }
    const a = await db.autoVerificationRule.findUnique({ where: { orgId_analyteId: { orgId, analyteId } } });
    return a && (a.maxDeltaPercent != null || a.maxDeltaAbsolute != null || a.deltaWindowDays != null) ? canonicalPayload(kind, { maxDeltaPercent: D(a.maxDeltaPercent), maxDeltaAbsolute: D(a.maxDeltaAbsolute), deltaWindowDays: a.deltaWindowDays }) : null;
  }

  /** Used by the legacy direct setters: with approval on, a change to a safety rule must go through a draft. An unchanged value passes. */
  async assertDirectChangeAllowed(orgId: string, kind: RuleKind, analyteId: string, next: Record<string, unknown>) {
    if (!this.enabled()) return;
    const cur = await this.effective(this.prisma, orgId, kind, analyteId);
    const nxt = canonicalPayload(kind, next);
    if (cur && samePayload(cur, nxt)) return;
    if (!cur && Object.values(nxt).every((v) => v == null)) return;
    throw new ConflictException({ code: "RULE_APPROVAL_REQUIRED", message: "critical-value and delta-check limits change only through an approved rule version (POST /safety-rules, then a different clinical approver)" });
  }

  async status(orgId: string) {
    const [drafts, approved, legacyCritical, legacyDelta] = await Promise.all([
      this.prisma.safetyRuleVersion.count({ where: { orgId, state: "DRAFT" } }),
      this.prisma.safetyRuleVersion.count({ where: { orgId, state: "APPROVED" } }),
      this.prisma.criticalRule.findMany({ where: { orgId, active: true }, select: { analyteId: true } }),
      this.prisma.autoVerificationRule.findMany({ where: { orgId, OR: [{ maxDeltaPercent: { not: null } }, { maxDeltaAbsolute: { not: null } }, { deltaWindowDays: { not: null } }] }, select: { analyteId: true } }),
    ]);
    const have = new Set((await this.prisma.safetyRuleVersion.findMany({ where: { orgId, state: "APPROVED" }, select: { kind: true, analyteId: true } })).map((v) => `${v.kind}:${v.analyteId}`));
    const unversioned = [...legacyCritical.map((r) => `CRITICAL_VALUE:${r.analyteId}`), ...legacyDelta.map((r) => `DELTA_CHECK:${r.analyteId}`)].filter((k) => !have.has(k)).length;
    return { enabled: this.enabled(), pendingDrafts: drafts, approvedVersions: approved, rulesWithoutApprovedVersion: unversioned, note: "Rules in force before approval was switched on keep firing; run the baseline to give them an approved version." };
  }

  list(orgId: string, q: { kind?: string; analyteId?: string; state?: string }) {
    return this.prisma.safetyRuleVersion.findMany({ where: { orgId, ...(q.kind ? { kind: q.kind } : {}), ...(q.analyteId ? { analyteId: q.analyteId } : {}), ...(q.state ? { state: q.state } : {}) }, orderBy: [{ analyteId: "asc" }, { kind: "asc" }, { version: "desc" }], take: 500 });
  }

  async draft(u: AuthUser, b: { kind: RuleKind; analyteId: string; payload: Record<string, unknown>; reason: string }) {
    this.requireOn();
    const parsed = payloadSchema(b.kind).safeParse(b.payload);
    if (!parsed.success) throw new BadRequestException({ code: "RULE_PAYLOAD_INVALID", errors: parsed.error.issues.map((i) => i.message) });
    if (!b.reason.trim()) throw new BadRequestException({ code: "REASON_REQUIRED" });
    const payload = canonicalPayload(b.kind, parsed.data as Record<string, unknown>);
    return this.prisma.$transaction(async (tx) => {
      const analyte = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Analyte" WHERE id = ${b.analyteId} AND "orgId" = ${u.orgId} FOR UPDATE`;
      if (!analyte.length) throw new NotFoundException({ code: "ANALYTE_NOT_FOUND" });
      const cur = await this.effective(tx, u.orgId, b.kind, b.analyteId);
      if (cur && samePayload(cur, payload)) throw new ConflictException({ code: "NO_CHANGE", message: "these limits are already in force" });
      const open = await tx.safetyRuleVersion.findFirst({ where: { orgId: u.orgId, kind: b.kind, analyteId: b.analyteId, state: "DRAFT" } });
      if (open) throw new ConflictException({ code: "DRAFT_ALREADY_OPEN", draftId: open.id, message: "approve, reject or withdraw the open draft first" });
      const last = await tx.safetyRuleVersion.findFirst({ where: { orgId: u.orgId, kind: b.kind, analyteId: b.analyteId }, orderBy: { version: "desc" } });
      const row = await tx.safetyRuleVersion.create({ data: { orgId: u.orgId, kind: b.kind, analyteId: b.analyteId, version: (last?.version ?? 0) + 1, payload: payload as Prisma.InputJsonValue, reason: b.reason.trim(), authorId: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "safety_rule.drafted", entityType: "SafetyRuleVersion", entityId: row.id, meta: { kind: b.kind, analyteId: b.analyteId, version: row.version, payload } }, tx);
      return row;
    });
  }

  private async approverFacts(u: AuthUser) {
    const s = await this.prisma.staffUser.findUnique({ where: { id: u.staffId }, select: { signatoryLicenceExpiresAt: true } });
    return { id: u.staffId, role: u.role, licenceExpired: signatoryLicenceExpired({ signatoryLicenceExpiresAt: s?.signatoryLicenceExpiresAt }) };
  }

  /** Writes the approved values to the table results.service reads (CriticalRule / AutoVerificationRule), inside the approval transaction. */
  private async apply(tx: Prisma.TransactionClient, orgId: string, kind: RuleKind, analyteId: string, p: Record<string, number | null>) {
    if (kind === "CRITICAL_VALUE") {
      await tx.criticalRule.updateMany({ where: { orgId, analyteId, active: true }, data: { active: false } });
      await tx.criticalRule.create({ data: { orgId, analyteId, criticalLow: p.criticalLow, criticalHigh: p.criticalHigh, ackWithinMinutes: p.ackWithinMinutes ?? 30 } });
    } else {
      const data = { maxDeltaPercent: p.maxDeltaPercent, maxDeltaAbsolute: p.maxDeltaAbsolute, deltaWindowDays: p.deltaWindowDays };
      await tx.autoVerificationRule.upsert({ where: { orgId_analyteId: { orgId, analyteId } }, create: { orgId, analyteId, enabled: false, ...data }, update: data });
    }
  }

  async approve(u: AuthUser, id: string, note?: string) {
    this.requireOn();
    const facts = await this.approverFacts(u);
    return this.prisma.$transaction(async (tx) => {
      const r0 = await tx.safetyRuleVersion.findFirst({ where: { id, orgId: u.orgId } });
      if (!r0) throw new NotFoundException({ code: "RULE_VERSION_NOT_FOUND" });
      await tx.$queryRaw`SELECT id FROM "Analyte" WHERE id = ${r0.analyteId} AND "orgId" = ${u.orgId} FOR UPDATE`;
      const r = await tx.safetyRuleVersion.findFirstOrThrow({ where: { id, orgId: u.orgId } });
      const verdict = canApprove(r, facts);
      if (!verdict.ok) throw new (verdict.code === "RULE_NOT_DRAFT" ? ConflictException : ForbiddenException)({ code: verdict.code });
      await tx.safetyRuleVersion.updateMany({ where: { orgId: u.orgId, kind: r.kind, analyteId: r.analyteId, state: "APPROVED" }, data: { state: "RETIRED" } });
      const row = await tx.safetyRuleVersion.update({ where: { id }, data: { state: "APPROVED", approverId: u.staffId, approverRole: u.role, approvedAt: new Date(), decisionNote: note ?? null } });
      await this.apply(tx, u.orgId, r.kind as RuleKind, r.analyteId, r.payload as Record<string, number | null>);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "safety_rule.approved", entityType: "SafetyRuleVersion", entityId: id, meta: { kind: r.kind, analyteId: r.analyteId, version: r.version, authorId: r.authorId } }, tx);
      return row;
    });
  }

  async reject(u: AuthUser, id: string, reason: string) {
    this.requireOn();
    const facts = await this.approverFacts(u);
    const r = await this.prisma.safetyRuleVersion.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "RULE_VERSION_NOT_FOUND" });
    const v = canApprove(r, { ...facts, id: facts.id });
    if (!v.ok && v.code !== "AUTHOR_CANNOT_APPROVE") throw new (v.code === "RULE_NOT_DRAFT" ? ConflictException : ForbiddenException)({ code: v.code });
    const res = await this.prisma.safetyRuleVersion.updateMany({ where: { id, orgId: u.orgId, state: "DRAFT" }, data: { state: "REJECTED", approverId: u.staffId, approverRole: u.role, decisionNote: reason } });
    if (!res.count) throw new ConflictException({ code: "RULE_NOT_DRAFT" });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "safety_rule.rejected", entityType: "SafetyRuleVersion", entityId: id, meta: { kind: r.kind, analyteId: r.analyteId, version: r.version } });
    return this.prisma.safetyRuleVersion.findUniqueOrThrow({ where: { id } });
  }

  async withdraw(u: AuthUser, id: string) {
    this.requireOn();
    const r = await this.prisma.safetyRuleVersion.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "RULE_VERSION_NOT_FOUND" });
    if (r.authorId !== u.staffId) throw new ForbiddenException({ code: "ONLY_AUTHOR_CAN_WITHDRAW" });
    const res = await this.prisma.safetyRuleVersion.updateMany({ where: { id, orgId: u.orgId, state: "DRAFT" }, data: { state: "WITHDRAWN" } });
    if (!res.count) throw new ConflictException({ code: "RULE_NOT_DRAFT" });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "safety_rule.withdrawn", entityType: "SafetyRuleVersion", entityId: id, meta: { kind: r.kind, analyteId: r.analyteId, version: r.version } });
    return this.prisma.safetyRuleVersion.findUniqueOrThrow({ where: { id } });
  }

  /**
   * One-time baseline: gives every rule that was already in force an APPROVED version 1 (author "legacy-import"), approved by the clinical user who runs it.
   * The values are NOT changed; nothing stops firing. Idempotent: rules that already have an approved version are skipped.
   */
  async baseline(u: AuthUser) {
    this.requireOn();
    const facts = await this.approverFacts(u);
    const v = canApprove({ state: "DRAFT", authorId: LEGACY_AUTHOR }, facts);
    if (!v.ok) throw new ForbiddenException({ code: v.code });
    let created = 0;
    await this.prisma.$transaction(async (tx) => {
      const crit = await tx.criticalRule.findMany({ where: { orgId: u.orgId, active: true } });
      const avr = await tx.autoVerificationRule.findMany({ where: { orgId: u.orgId, OR: [{ maxDeltaPercent: { not: null } }, { maxDeltaAbsolute: { not: null } }, { deltaWindowDays: { not: null } }] } });
      const items: { kind: RuleKind; analyteId: string; payload: Record<string, number | null> }[] = [
        ...crit.map((r) => ({ kind: "CRITICAL_VALUE" as const, analyteId: r.analyteId, payload: canonicalPayload("CRITICAL_VALUE", { criticalLow: D(r.criticalLow), criticalHigh: D(r.criticalHigh), ackWithinMinutes: r.ackWithinMinutes }) })),
        ...avr.map((r) => ({ kind: "DELTA_CHECK" as const, analyteId: r.analyteId, payload: canonicalPayload("DELTA_CHECK", { maxDeltaPercent: D(r.maxDeltaPercent), maxDeltaAbsolute: D(r.maxDeltaAbsolute), deltaWindowDays: r.deltaWindowDays }) })),
      ];
      for (const it of items) {
        if (await tx.safetyRuleVersion.findFirst({ where: { orgId: u.orgId, kind: it.kind, analyteId: it.analyteId, state: { in: ["APPROVED", "DRAFT"] } } })) continue;
        const last = await tx.safetyRuleVersion.findFirst({ where: { orgId: u.orgId, kind: it.kind, analyteId: it.analyteId }, orderBy: { version: "desc" } });
        await tx.safetyRuleVersion.create({ data: { orgId: u.orgId, kind: it.kind, analyteId: it.analyteId, version: (last?.version ?? 0) + 1, state: "APPROVED", payload: it.payload as Prisma.InputJsonValue, reason: "baseline of the rule in force before approval was switched on", authorId: LEGACY_AUTHOR, approverId: u.staffId, approverRole: u.role, approvedAt: new Date(), baseline: true } });
        created++;
      }
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "safety_rule.baselined", entityType: "SafetyRuleVersion", entityId: u.orgId, meta: { created } }, tx);
    });
    return { created };
  }
}
