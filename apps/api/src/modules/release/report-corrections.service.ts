import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import type { Db } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { affectedRecipients, correctionStatus, recipientStatus, type DeliveryFact } from "./report-correction.core";

/** G01 S08: persists the affected recipients and the status of each corrected report version. `sync` is idempotent and is called wherever the facts change (sign, release, delivery). */
@Injectable()
export class ReportCorrectionsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Opens (first call) or refreshes the correction record of a version above 1. A first version has no correction: returns null. */
  async sync(db: Db, orgId: string, reportVersionId: string, by: string) {
    const rv = await db.reportVersion.findFirst({ where: { id: reportVersionId, orgId }, include: { releases: true, order: { select: { referringDoctorPhone: true } } } });
    if (!rv || rv.version <= 1) return null;
    const earlier = await db.reportVersion.findMany({ where: { orgId, orderId: rv.orderId, version: { lt: rv.version } }, include: { releases: true }, orderBy: { version: "desc" } });
    const deliveries = await db.reportDelivery.findMany({ where: { orgId, orderId: rv.orderId } });
    const fact = (d: { recipientType: string; channel: string; status: string }): DeliveryFact => ({ recipientType: d.recipientType, channel: d.channel, status: d.status === "SENT" ? "SENT" : "FAILED" });
    const recipients = affectedRecipients({
      releaseChannels: earlier.flatMap((v) => v.releases.map((r) => r.channel as string)),
      deliveries: deliveries.filter((d) => earlier.some((v) => v.id === d.reportVersionId)).map(fact),
      anyReleased: earlier.some((v) => v.releases.length > 0),
      hasReferringDoctor: Boolean(rv.order.referringDoctorPhone),
    });
    const cur = { releaseChannels: rv.releases.map((r) => r.channel as string), deliveries: deliveries.filter((d) => d.reportVersionId === rv.id).map(fact) };
    const statuses = recipients.map((r) => recipientStatus(r, cur));
    const released = rv.releases.length > 0;
    const status = correctionStatus(released, statuses);
    const now = new Date();
    const releasedAt = released ? rv.releases.map((r) => r.releasedAt).sort((a, b) => a.getTime() - b.getTime())[0]! : null;
    const row = await db.reportCorrection.upsert({
      where: { correctedVersionId: rv.id },
      create: { orgId, orderId: rv.orderId, correctedVersionId: rv.id, correctedVersion: rv.version, supersededVersionId: earlier[0]!.id, reason: rv.correctionReason, status, openedBy: by, releasedAt, completedAt: status === "COMPLETE" ? now : null },
      update: { status, releasedAt, ...(status === "COMPLETE" ? { completedAt: now } : { completedAt: null }) },
    });
    for (const [i, r] of recipients.entries()) {
      const st = statuses[i]!;
      await db.reportCorrectionRecipient.upsert({
        where: { correctionId_recipientType_channel: { correctionId: row.id, recipientType: r.recipientType, channel: r.channel } },
        create: { orgId, correctionId: row.id, recipientType: r.recipientType, channel: r.channel, status: st, notifiedAt: st === "NOTIFIED" ? now : null },
        update: { status: st, notifiedAt: st === "NOTIFIED" ? now : null },
      });
    }
    return row;
  }

  /** Correction records of an order, newest version first, with every affected recipient and its status. */
  async forOrder(u: AuthUser, orderId: string) {
    if (!(await this.prisma.labOrder.findFirst({ where: { id: orderId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    const rows = await this.prisma.reportCorrection.findMany({ where: { orgId: u.orgId, orderId }, orderBy: { correctedVersion: "desc" }, include: { recipients: { orderBy: [{ recipientType: "asc" }, { channel: "asc" }] } } });
    return rows.map((c) => ({
      correctedVersion: c.correctedVersion, correctedVersionId: c.correctedVersionId, supersededVersionId: c.supersededVersionId, reason: c.reason, status: c.status,
      openedAt: c.openedAt, releasedAt: c.releasedAt, completedAt: c.completedAt,
      recipients: c.recipients.map((r) => ({ recipientType: r.recipientType, channel: r.channel, status: r.status, notifiedAt: r.notifiedAt })),
    }));
  }
}
