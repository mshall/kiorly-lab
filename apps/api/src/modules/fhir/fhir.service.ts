import { Inject, Injectable } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { type FhirResource, bundle, diagnosticReportToFhir, observationToFhir, patientToFhir, serviceRequestToFhir, specimenToFhir } from "./fhir.mapping";

export const FHIR_TYPES = ["Patient", "ServiceRequest", "Specimen", "Observation", "DiagnosticReport"] as const;
export type FhirType = (typeof FHIR_TYPES)[number];
export const isFhirType = (t: string): t is FhirType => (FHIR_TYPES as readonly string[]).includes(t);

/** A failure rendered as an OperationOutcome by the controller. */
export class FhirError extends Error {
  readonly status: number; readonly issueCode: string;
  constructor(status: number, issueCode: string, message: string) { super(message); this.status = status; this.issueCode = issueCode; }
}
const MAX_COUNT = 100;

/**
 * L-P1-13 read-only FHIR R4 export built from existing records. Off by default per organisation (turning it off deletes nothing). Every query is scoped to the caller's organisation
 * (and branches when the caller is restricted to some). Only released results are exported; unreleased and rejected values never leave. Each read is audited with type and count only.
 */
@Injectable()
export class FhirService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  async status(orgId: string) { const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { fhirExportEnabled: true } }); return { enabled: t.fhirExportEnabled, fhirVersion: "4.0.1", resources: FHIR_TYPES, readOnly: true, conformance: "Mapping only. Not validated by the HL7 validator, not conformance tested, not certified." }; }
  async setEnabled(u: AuthUser, enabled: boolean) {
    await this.prisma.tenant.update({ where: { id: u.orgId }, data: { fhirExportEnabled: enabled } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "fhir_export.setting", entityType: "Tenant", entityId: u.orgId, meta: { enabled } });
    return this.status(u.orgId);
  }
  async assertEnabled(orgId: string) { if (!(await this.status(orgId)).enabled) throw new FhirError(403, "forbidden", "FHIR export is switched off for this organisation"); }

  private page(q: { _count?: string; _page?: string }) {
    const count = Math.min(Math.max(Number.parseInt(q._count ?? "50", 10) || 50, 1), MAX_COUNT);
    const page = Math.max(Number.parseInt(q._page ?? "1", 10) || 1, 1);
    return { count, page, skip: (page - 1) * count };
  }
  private labs(u: AuthUser) { return u.labIds.length ? { labId: { in: u.labIds } } : {}; }

  async search(u: AuthUser, type: FhirType, q: { patient?: string; _count?: string; _page?: string }, path: string) {
    await this.assertEnabled(u.orgId);
    const { count, page, skip } = this.page(q);
    const take = count + 1;
    const rows = await this.rows(u, type, { patient: q.patient, skip, take });
    const more = rows.length > count;
    const resources = rows.slice(0, count);
    const qs = (p: number) => `?${q.patient ? `patient=${encodeURIComponent(q.patient)}&` : ""}_count=${count}&_page=${p}`;
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "fhir_export.search", entityType: type, entityId: "-", meta: { count: resources.length, page } });
    return bundle(resources, { self: `${path}${qs(page)}`, next: more ? `${path}${qs(page + 1)}` : undefined });
  }

  async read(u: AuthUser, type: FhirType, id: string): Promise<FhirResource> {
    await this.assertEnabled(u.orgId);
    const rows = await this.rows(u, type, { id, skip: 0, take: 1 });
    if (!rows[0]) throw new FhirError(404, "not-found", `${type}/${id} not found`);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "fhir_export.read", entityType: type, entityId: id });
    return rows[0];
  }

  private async rows(u: AuthUser, type: FhirType, o: { id?: string; patient?: string; skip: number; take: number }): Promise<FhirResource[]> {
    const orgId = u.orgId, labs = this.labs(u), idf = o.id ? { id: o.id } : {};
    const page = { skip: o.skip, take: o.take };
    if (type === "Patient") {
      const rows = await this.prisma.patientRef.findMany({ where: { orgId, ...idf, ...(o.patient ? { id: o.patient } : {}) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], ...page });
      return rows.map((p) => patientToFhir(p));
    }
    if (type === "Specimen") {
      const rows = await this.prisma.specimen.findMany({ where: { orgId, ...labs, ...idf, ...(o.patient ? { order: { patientId: o.patient } } : {}) }, include: { order: { select: { patientId: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], ...page });
      return rows.map((s) => specimenToFhir(s));
    }
    if (type === "ServiceRequest") {
      const rows = await this.prisma.orderItem.findMany({
        where: { ...idf, order: { orgId, ...labs, ...(o.patient ? { patientId: o.patient } : {}) } },
        include: { test: { select: { code: true, nameEn: true, loincCode: true } }, order: { select: { id: true, patientId: true, status: true, priority: true, orderNumber: true, createdAt: true, referringDoctorName: true, clinicalInfo: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], ...page,
      });
      return rows.map((r) => serviceRequestToFhir({ ...r, status: r.status }));
    }
    if (type === "Observation") {
      const rows = await this.prisma.result.findMany({
        where: { orgId, ...idf, releasedAt: { not: null }, status: { in: ["RELEASED", "CORRECTED", "ENTERED_IN_ERROR"] }, specimen: { ...labs, ...(o.patient ? { order: { patientId: o.patient } } : {}) } },
        include: { specimen: { select: { collectedAt: true, order: { select: { patientId: true } } } }, analyte: { select: { code: true, nameEn: true, loincCode: true } }, orderItem: { select: { id: true } } },
        orderBy: [{ enteredAt: "asc" }, { id: "asc" }], ...page,
      });
      return rows.map((r) => observationToFhir({ ...r, orderItemId: r.orderItemId })).filter((x): x is FhirResource => x !== null);
    }
    const rows = await this.prisma.reportVersion.findMany({
      where: { orgId, ...idf, order: { ...labs, ...(o.patient ? { patientId: o.patient } : {}) } },
      include: { order: { select: { patientId: true, orderNumber: true } }, releasedResults: { select: { id: true, status: true, specimenId: true } }, verification: { select: { revokedAt: true } } },
      orderBy: [{ signedAt: "asc" }, { id: "asc" }], ...page,
    });
    const latest = new Map((await this.prisma.reportVersion.groupBy({ by: ["orderId"], where: { orgId, orderId: { in: [...new Set(rows.map((r) => r.orderId))] } }, _max: { version: true } })).map((g) => [g.orderId, g._max.version ?? 1]));
    return rows.map((r) => diagnosticReportToFhir(r, latest.get(r.orderId) ?? r.version));
  }
}
