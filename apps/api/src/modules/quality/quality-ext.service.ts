import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { SliService } from "../observability/sli.service";
import { QualityService } from "./quality.service";

/** Evidence is CURRENT until its validity date; no date means it does not lapse by itself. Pure. */
export const evidenceStatus = (validUntil: Date | null, now = new Date()): "CURRENT" | "EXPIRED" => (validUntil && validUntil < now ? "EXPIRED" : "CURRENT");
/** A staff member is competent for a competency when the LATEST assessment is COMPETENT and not past its validity. Pure. */
export function competencyState(history: { result: "COMPETENT" | "NOT_YET_COMPETENT"; assessedAt: Date; validUntil: Date | null }[], now = new Date()): "COMPETENT" | "EXPIRED" | "NOT_YET_COMPETENT" | "NOT_ASSESSED" {
  const last = [...history].sort((a, b) => b.assessedAt.getTime() - a.assessedAt.getTime())[0];
  if (!last) return "NOT_ASSESSED";
  if (last.result !== "COMPETENT") return "NOT_YET_COMPETENT";
  return last.validUntil && last.validUntil < now ? "EXPIRED" : "COMPETENT";
}

/** Quality completion (ADR-090): internal audits with findings that become NCRs, management review with a frozen snapshot of its inputs, competency records, accreditation evidence. */
@Injectable()
export class QualityExtService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(QualityService) private readonly quality: QualityService, @Inject(SliService) private readonly sli: SliService) {}

  // ---- internal audits
  async planAudit(u: AuthUser, b: { title: string; scope: string; plannedAt: string; auditorId: string }) {
    const aud = await this.prisma.staffUser.findFirst({ where: { id: b.auditorId, orgId: u.orgId, active: true } });
    if (!aud) throw new NotFoundException({ code: "AUDITOR_NOT_FOUND" });
    const a = await this.prisma.internalAudit.create({ data: { orgId: u.orgId, title: b.title, scope: b.scope, plannedAt: new Date(b.plannedAt), auditorId: b.auditorId, createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "audit.plan", entityType: "InternalAudit", entityId: a.id });
    return a;
  }
  listAudits(orgId: string) { return this.prisma.internalAudit.findMany({ where: { orgId }, include: { findings: true }, orderBy: { plannedAt: "desc" }, take: 100 }); }
  async startAudit(u: AuthUser, id: string) {
    const a = await this.prisma.internalAudit.findFirst({ where: { id, orgId: u.orgId } });
    if (!a) throw new NotFoundException({ code: "AUDIT_NOT_FOUND" });
    if (a.status !== "PLANNED") throw new ConflictException({ code: "AUDIT_NOT_PLANNED", status: a.status });
    return this.prisma.internalAudit.update({ where: { id }, data: { status: "IN_PROGRESS" } });
  }
  /** A finding of severity MAJOR or MINOR raises a non-conformity (source AUDIT) in the same transaction; an observation does not. The auditor may not audit their own area alone: the audit's auditor is the one who records findings. */
  async addFinding(u: AuthUser, auditId: string, b: { clause: string; severity: "MAJOR" | "MINOR" | "OBSERVATION"; description: string }) {
    const a = await this.prisma.internalAudit.findFirst({ where: { id: auditId, orgId: u.orgId } });
    if (!a) throw new NotFoundException({ code: "AUDIT_NOT_FOUND" });
    if (a.status !== "IN_PROGRESS") throw new ConflictException({ code: "AUDIT_NOT_IN_PROGRESS", status: a.status });
    if (a.auditorId !== u.staffId) throw new ForbiddenException({ code: "ONLY_THE_AUDITOR_RECORDS_FINDINGS" });
    return this.prisma.$transaction(async (tx) => {
      let ncrId: string | null = null;
      if (b.severity !== "OBSERVATION") {
        const n = await this.quality.raiseNcr(u, { title: `Audit finding ${b.clause}: ${a.title}`.slice(0, 160), description: b.description, severity: b.severity === "MAJOR" ? "MAJOR" : "MINOR", source: "AUDIT", relatedType: "InternalAudit", relatedId: a.id }, tx);
        ncrId = (n as { id: string }).id;
      }
      const f = await tx.auditFinding.create({ data: { orgId: u.orgId, auditId, clause: b.clause, severity: b.severity, description: b.description, ncrId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "audit.finding", entityType: "InternalAudit", entityId: auditId, meta: { severity: b.severity, ncr: Boolean(ncrId) } }, tx);
      return f;
    });
  }
  async completeAudit(u: AuthUser, id: string, summary: string) {
    const a = await this.prisma.internalAudit.findFirst({ where: { id, orgId: u.orgId } });
    if (!a) throw new NotFoundException({ code: "AUDIT_NOT_FOUND" });
    if (a.status !== "IN_PROGRESS") throw new ConflictException({ code: "AUDIT_NOT_IN_PROGRESS", status: a.status });
    const out = await this.prisma.internalAudit.update({ where: { id }, data: { status: "COMPLETED", summary, completedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "audit.complete", entityType: "InternalAudit", entityId: id });
    return out;
  }

  // ---- management review
  /** Collects what the review must consider and freezes it: open NCRs and overdue CAPA, audits of the last 12 months, and the service indicators at that moment. */
  async reviewInputs(orgId: string) {
    const since = new Date(Date.now() - 365 * 86_400_000);
    const [openNcr, majorOpen, overdueCapa, audits, findings, sli] = await Promise.all([
      this.prisma.ncr.count({ where: { orgId, status: { not: "CLOSED" } } }), this.prisma.ncr.count({ where: { orgId, status: { not: "CLOSED" }, severity: "MAJOR" } }),
      this.prisma.capaAction.count({ where: { orgId, status: "OPEN", dueAt: { lt: new Date() } } }),
      this.prisma.internalAudit.count({ where: { orgId, status: "COMPLETED", completedAt: { gte: since } } }), this.prisma.auditFinding.count({ where: { orgId, createdAt: { gte: since } } }),
      this.sli.compute(orgId, 24 * 30),
    ]);
    return { generatedAt: new Date().toISOString(), openNonConformities: openNcr, openMajorNonConformities: majorOpen, overdueCapa, auditsCompleted12m: audits, auditFindings12m: findings, indicators: sli.indicators.map((i) => ({ id: i.id, status: i.status, value: i.value })) };
  }
  async holdReview(u: AuthUser, b: { heldAt: string; attendees: string[]; decisions: string; actions?: { title: string; description: string }[] }) {
    const inputs = await this.reviewInputs(u.orgId);
    return this.prisma.$transaction(async (tx) => {
      const ncrIds: string[] = [];
      for (const a of b.actions ?? []) ncrIds.push(((await this.quality.raiseNcr(u, { title: a.title, description: a.description, source: "MANUAL", relatedType: "ManagementReview" }, tx)) as { id: string }).id);
      const r = await tx.managementReview.create({ data: { orgId: u.orgId, heldAt: new Date(b.heldAt), attendees: b.attendees, inputs: inputs as unknown as Prisma.InputJsonValue, decisions: b.decisions, actionNcrIds: ncrIds, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "management_review.held", entityType: "ManagementReview", entityId: r.id, meta: { actions: ncrIds.length } }, tx);
      return r;
    });
  }
  listReviews(orgId: string) { return this.prisma.managementReview.findMany({ where: { orgId }, orderBy: { heldAt: "desc" }, take: 50 }); }

  // ---- competency
  async assess(u: AuthUser, b: { staffId: string; competency: string; result: "COMPETENT" | "NOT_YET_COMPETENT"; validUntil?: string; note?: string }) {
    if (b.staffId === u.staffId) throw new ForbiddenException({ code: "CANNOT_ASSESS_YOURSELF" });
    if (!(await this.prisma.staffUser.findFirst({ where: { id: b.staffId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "STAFF_NOT_FOUND" });
    const r = await this.prisma.competencyRecord.create({ data: { orgId: u.orgId, staffId: b.staffId, competency: b.competency.toUpperCase(), result: b.result, assessedBy: u.staffId, validUntil: b.validUntil ? new Date(b.validUntil) : null, note: b.note } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "competency.assess", entityType: "StaffUser", entityId: b.staffId, meta: { competency: r.competency, result: b.result } });
    return r;
  }
  async competencyMatrix(orgId: string) {
    const [staff, recs] = await Promise.all([this.prisma.staffUser.findMany({ where: { orgId, active: true }, select: { id: true, displayName: true, role: true } }), this.prisma.competencyRecord.findMany({ where: { orgId } })]);
    const comps = [...new Set(recs.map((r) => r.competency))].sort();
    return { competencies: comps, staff: staff.map((s) => ({ ...s, states: Object.fromEntries(comps.map((c) => [c, competencyState(recs.filter((r) => r.staffId === s.id && r.competency === c))])) })) };
  }

  // ---- accreditation evidence
  async addEvidence(u: AuthUser, b: { clause: string; title: string; evidenceRef: string; ownerId?: string; validUntil?: string }) {
    const e = await this.prisma.accreditationEvidence.create({ data: { orgId: u.orgId, clause: b.clause.trim(), title: b.title, evidenceRef: b.evidenceRef, ownerId: b.ownerId, validUntil: b.validUntil ? new Date(b.validUntil) : null, createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "accreditation_evidence.add", entityType: "AccreditationEvidence", entityId: e.id, meta: { clause: e.clause } });
    return { ...e, status: evidenceStatus(e.validUntil) };
  }
  /** Coverage of the clauses the lab says it must cover: a clause is COVERED only by current evidence; nothing is inferred and no standard text is shipped (the lab names its own clauses). */
  async coverage(orgId: string, required: string[]) {
    const all = await this.prisma.accreditationEvidence.findMany({ where: { orgId }, orderBy: { clause: "asc" } });
    const rows = (required.length ? required : [...new Set(all.map((e) => e.clause))]).map((c) => {
      const ev = all.filter((e) => e.clause === c);
      const cur = ev.filter((e) => evidenceStatus(e.validUntil) === "CURRENT");
      return { clause: c, status: cur.length ? "COVERED" : ev.length ? "EXPIRED" : "MISSING", evidence: ev.map((e) => ({ id: e.id, title: e.title, evidenceRef: e.evidenceRef, validUntil: e.validUntil, status: evidenceStatus(e.validUntil) })) };
    });
    return { covered: rows.filter((r) => r.status === "COVERED").length, total: rows.length, rows, note: "Evidence coverage the lab maintains for itself. It is not an accreditation and says nothing about the lab's standing with an accreditation body." };
  }
}
