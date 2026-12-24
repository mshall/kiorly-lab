import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { hasPermission } from "../../auth/rbac";
import { PrismaService } from "../../prisma/prisma.service";
import { buildAccessionLookup } from "./accession-lookup.core";

/** G01 S08: lookup by a PERMITTED accession (own organisation, own labs). Read-only; one query set per call. */
@Injectable()
export class AccessionLookupService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async lookup(u: AuthUser, accession: string, now = new Date()) {
    const sp = await this.prisma.specimen.findFirst({
      where: { orgId: u.orgId, accessionNumber: accession, ...(u.labIds.length ? { labId: { in: u.labIds } } : {}) },
    });
    // same answer for "does not exist" and "not yours": an accession outside the caller's scope is never confirmed
    if (!sp) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
    const canReports = hasPermission(u.role, "reports.read");
    const [custody, assignments, manifestItems, recollection, referral, audits, items] = await Promise.all([
      this.prisma.custodyEvent.findMany({ where: { orgId: u.orgId, specimenId: sp.id }, orderBy: { occurredAt: "asc" } }),
      this.prisma.storageAssignment.findMany({ where: { orgId: u.orgId, specimenId: sp.id }, include: { unit: { select: { name: true } } } }),
      this.prisma.manifestItem.findMany({ where: { orgId: u.orgId, specimenId: sp.id }, include: { manifest: { include: { events: { orderBy: { at: "asc" } } } } } }),
      this.prisma.recollectionRequest.findUnique({ where: { rejectedSpecimenId: sp.id } }),
      this.prisma.referralOrder.findFirst({ where: { fromOrgId: u.orgId, fromOrderId: sp.orderId }, orderBy: { createdAt: "desc" } }),
      this.prisma.auditLog.findMany({ where: { orgId: u.orgId, entityType: "Specimen", entityId: sp.id, action: { in: ["specimen.label_print", "specimen.label_reprint"] } }, orderBy: { at: "asc" } }),
      this.prisma.orderItem.findMany({ where: { orderId: sp.orderId, specimenId: sp.id }, include: { test: { select: { code: true, tatMinutes: true } }, results: { select: { releasedAt: true, status: true } } } }),
    ]);

    // partner's own published turnaround (NetworkOffer.tatHours): longest across the referred lines; absent => no late judgement
    let referralTat: number | null = null;
    if (referral) {
      const codes = (Array.isArray(referral.lines) ? (referral.lines as { partnerTestCode?: string }[]) : []).map((l) => l.partnerTestCode).filter((c): c is string => Boolean(c));
      const offers = codes.length ? await this.prisma.networkOffer.findMany({ where: { orgId: referral.toOrgId, testCode: { in: codes } }, select: { tatHours: true } }) : [];
      const hours = offers.map((o) => o.tatHours).filter((h): h is number => h != null);
      referralTat = hours.length === codes.length && hours.length > 0 ? Math.max(...hours) : null;
    }

    let versions = null as null | Parameters<typeof buildAccessionLookup>[0]["versions"];
    let deliveries = null as null | Parameters<typeof buildAccessionLookup>[0]["deliveries"];
    if (canReports) {
      const rvs = await this.prisma.reportVersion.findMany({ where: { orgId: u.orgId, orderId: sp.orderId }, orderBy: { version: "asc" }, include: { releases: true, verification: { select: { revokedAt: true } } } });
      versions = rvs.map((v) => ({
        id: v.id, version: v.version, signedBy: v.signedBy, signedAt: v.signedAt, correctionReason: v.correctionReason, revoked: Boolean(v.verification?.revokedAt),
        releasedChannels: v.releases.map((r) => r.channel), releasedAt: v.releases.map((r) => r.releasedAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
      }));
      deliveries = (await this.prisma.reportDelivery.findMany({ where: { orgId: u.orgId, orderId: sp.orderId }, orderBy: { createdAt: "asc" } }))
        .map((d) => ({ reportVersionId: d.reportVersionId, recipientType: d.recipientType, channel: d.channel as string, status: d.status as string, attempt: d.attempt, createdAt: d.createdAt }));
    }

    const staffIds = new Set<string>([...custody.map((c) => c.actorId), ...audits.map((a) => a.actorId).filter((x): x is string => Boolean(x)), ...(versions ?? []).map((v) => v.signedBy)]);
    const names: Record<string, string> = {};
    if (staffIds.size) for (const s of await this.prisma.staffUser.findMany({ where: { orgId: u.orgId, id: { in: [...staffIds] } }, select: { id: true, displayName: true } })) names[s.id] = s.displayName;

    // clock start: receipt in the laboratory, else collection, else accessioning
    const received = custody.find((c) => c.type === "RECEIVED")?.occurredAt;
    const startedAt = received ?? sp.collectedAt ?? sp.createdAt;
    const tat = items.map((it) => {
      const rel = it.results.filter((r) => r.releasedAt && r.status === "RELEASED").map((r) => r.releasedAt as Date);
      return { testCode: it.test.code, tatMinutes: it.test.tatMinutes, startedAt, releasedAt: rel.length ? new Date(Math.max(...rel.map((d) => d.getTime()))) : null };
    });

    return buildAccessionLookup({
      now,
      specimen: { id: sp.id, accessionNumber: sp.accessionNumber, status: sp.status, specimenType: sp.specimenType, rejectionReason: sp.rejectionReason, labelsPrinted: sp.labelsPrinted, createdAt: sp.createdAt },
      custody: custody.map((c) => ({ type: c.type, actorId: c.actorId, location: c.location, note: c.note, occurredAt: c.occurredAt })),
      storage: assignments.map((a) => ({ unitName: a.unit.name, slot: a.slot, assignedAt: a.assignedAt, releasedAt: a.releasedAt })),
      manifests: manifestItems.map((m) => ({ number: m.manifest.number, status: m.manifest.status, itemStatus: m.status, events: m.manifest.events.map((e) => ({ status: e.status, at: e.at, location: e.location })) })),
      recollection: recollection ? { status: recollection.status, reason: recollection.reason, createdAt: recollection.createdAt } : null,
      referral: referral ? { number: referral.number, status: referral.status, sentAt: referral.sentAt, returnedAt: referral.returnedAt, failReason: referral.failReason, tatHours: referralTat } : null,
      audits: audits.map((a) => ({ action: a.action, actorId: a.actorId, at: a.at, meta: (a.meta ?? null) as Record<string, unknown> | null })),
      versions, deliveries, tat, staffNames: names,
    });
  }
}
