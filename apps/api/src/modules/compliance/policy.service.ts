import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PolicyKind, Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

const CHECK: Record<PolicyKind, (key: string, v: Record<string, unknown>) => string | null> = {
  RESTRICTED_TEST: (k, v) => (!k || k === "ALL" ? "a test code is required" : v.retired === true || typeof v.requiresReferral === "boolean" ? null : "value.requiresReferral (boolean) is required"),
  HOME_COLLECTION_ALLOWED: (k, v) => (!k || k === "ALL" ? "a test code is required" : v.retired === true || typeof v.allowed === "boolean" ? null : "value.allowed (boolean) is required"),
  RETENTION: (k, v) => (!["SPECIMEN", "REPORT"].includes(k) ? "subject must be SPECIMEN or REPORT" : v.retired === true || (Number.isInteger(v.days) && (v.days as number) >= 1 && (v.days as number) <= 36500) ? null : "value.days (1..36500) is required"),
  CRITICAL_WINDOW: (k, v) => (k !== "ALL" ? "subject must be ALL" : v.retired === true || (Number.isInteger(v.maxAckMinutes) && (v.maxAckMinutes as number) >= 1 && (v.maxAckMinutes as number) <= 1440) ? null : "value.maxAckMinutes (1..1440) is required"),
};

/** L-P0-3 (ADR-087): versioned, effective-dated, maker-checker rules per market. A change is proposed by one person and approved by another; retiring is itself a proposed version. */
@Injectable()
export class PolicyService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  list(orgId: string, q: { kind?: string; status?: string }) {
    return this.prisma.policyRule.findMany({ where: { orgId, ...(q.kind ? { kind: q.kind as PolicyKind } : {}), ...(q.status ? { status: q.status as never } : {}) }, orderBy: [{ kind: "asc" }, { subjectKey: "asc" }, { version: "desc" }], take: 500 });
  }

  async propose(u: AuthUser, b: { kind: PolicyKind; subjectKey: string; value: Record<string, unknown>; effectiveFrom?: string; effectiveTo?: string | null; source?: string; note?: string }) {
    const key = b.kind === "CRITICAL_WINDOW" ? "ALL" : b.subjectKey.trim().toUpperCase();
    const err = CHECK[b.kind](key, b.value);
    if (err) throw new BadRequestException({ code: "POLICY_VALUE_INVALID", message: err });
    const from = b.effectiveFrom ? new Date(b.effectiveFrom) : new Date();
    const to = b.effectiveTo ? new Date(b.effectiveTo) : null;
    if (to && to <= from) throw new BadRequestException({ code: "POLICY_DATES_INVALID" });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId }, select: { marketCode: true } });
    if (await this.prisma.policyRule.findFirst({ where: { orgId: u.orgId, kind: b.kind, subjectKey: key, status: "PENDING_APPROVAL" }, select: { id: true } })) throw new ConflictException({ code: "POLICY_CHANGE_ALREADY_PENDING" });
    const last = await this.prisma.policyRule.findFirst({ where: { orgId: u.orgId, marketCode: tenant.marketCode, kind: b.kind, subjectKey: key }, orderBy: { version: "desc" } });
    const r = await this.prisma.policyRule.create({ data: { orgId: u.orgId, marketCode: tenant.marketCode, kind: b.kind, subjectKey: key, value: b.value as Prisma.InputJsonValue, version: (last?.version ?? 0) + 1, effectiveFrom: from, effectiveTo: to, source: b.source, note: b.note, createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "policy.propose", entityType: "PolicyRule", entityId: r.id, meta: { kind: b.kind, subjectKey: key, version: r.version } });
    return r;
  }

  async approve(u: AuthUser, id: string) {
    const r = await this.prisma.policyRule.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "POLICY_RULE_NOT_FOUND" });
    if (r.status !== "PENDING_APPROVAL") throw new ConflictException({ code: "POLICY_NOT_PENDING", status: r.status });
    if (r.createdBy === u.staffId) throw new ForbiddenException({ code: "SECOND_PERSON_REQUIRED", message: "a different person must approve a policy change" });
    return this.prisma.$transaction(async (tx) => {
      await tx.policyRule.updateMany({ where: { orgId: u.orgId, marketCode: r.marketCode, kind: r.kind, subjectKey: r.subjectKey, status: "ACTIVE" }, data: { status: "SUPERSEDED", effectiveTo: r.effectiveFrom > new Date() ? r.effectiveFrom : new Date() } });
      const out = await tx.policyRule.update({ where: { id }, data: { status: "ACTIVE", approvedBy: u.staffId, approvedAt: new Date() } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "policy.approve", entityType: "PolicyRule", entityId: id, meta: { kind: r.kind, subjectKey: r.subjectKey, version: r.version } }, tx);
      return out;
    });
  }

  async reject(u: AuthUser, id: string, note?: string) {
    const r = await this.prisma.policyRule.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "POLICY_RULE_NOT_FOUND" });
    if (r.status !== "PENDING_APPROVAL") throw new ConflictException({ code: "POLICY_NOT_PENDING", status: r.status });
    const out = await this.prisma.policyRule.update({ where: { id }, data: { status: "REJECTED", note: note ?? r.note } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "policy.reject", entityType: "PolicyRule", entityId: id });
    return out;
  }
}
