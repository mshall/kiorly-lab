import { BadRequestException, Inject, Injectable, NotFoundException, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { validateEvent } from "@kiorly/contracts";
import type { Prisma } from "../generated/prisma/client";
import { AuditService } from "../audit/audit.service";
import { InboundInboxService } from "../inbound/inbound-inbox.service";
import { PrismaService } from "../prisma/prisma.service";

export const RESULT_DELIVERY_CONSUMER = "kiorex-result-delivery";
const TYPES = ["LabResultDeliveryHeld", "LabResultDeliveryResolved"] as const;
type Env = { eventId: string; type: (typeof TYPES)[number]; data: Record<string, unknown> };

/**
 * Contracts 1.42.0 (G-P1-07, Lab merges): Kiorex tells the laboratory that it HELD a released lab result instead of placing it in a Kiorex account (reason
 * ACCOUNT_MISMATCH, usually after a patient merge), and later how ops resolved it. Ids and closed codes only; never a patient reference or a value.
 * The Lab records it (deduplicated through the shared inbox, audited) so the merge review and the report's delivery history can show it. It changes no result,
 * report or release: a hold on the Kiorex side is not a clinical decision of the Lab.
 */
@Injectable()
export class ResultDeliveryService implements OnModuleInit {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(InboundInboxService) private readonly inbox: InboundInboxService) {}
  onModuleInit() { this.inbox.register(RESULT_DELIVERY_CONSUMER, (tx, row) => this.apply(tx, row.orgId, (row.payload as { envelope: Env }).envelope)); }

  async receive(orgId: string, env: Env) {
    if (!env || !TYPES.includes(env.type)) throw new BadRequestException({ code: "EVENT_TYPE_NOT_ACCEPTED", accepted: TYPES });
    const v = validateEvent(env.type as never, env);
    if (!v.valid) throw new BadRequestException({ code: "EVENT_CONTRACT_VIOLATION", errors: (v as { errors?: unknown }).errors });
    const d = env.data;
    // only this organisation's laboratory, order and report: anything else is not ours to record
    const [lab, report] = await Promise.all([
      this.prisma.lab.findFirst({ where: { id: String(d.labId), orgId }, select: { id: true } }),
      this.prisma.reportVersion.findFirst({ where: { id: String(d.reportId), orgId, orderId: String(d.orderId) }, select: { id: true, version: true } }),
    ]);
    if (!lab || !report) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    const r = await this.inbox.deliver({ orgId, consumer: RESULT_DELIVERY_CONSUMER, eventId: env.eventId, eventType: env.type, payload: { envelope: env } as Prisma.InputJsonValue }, (tx) => this.apply(tx, orgId, env));
    if (r.outcome === "APPLIED") return { applied: true as const, eventId: env.eventId };
    if (r.outcome === "DUPLICATE_IGNORED") return { duplicate: true as const, eventId: env.eventId };
    if (r.outcome === "DEAD_LETTERED") return { deadLettered: true as const, eventId: env.eventId };
    throw new ServiceUnavailableException({ code: "INBOX_RETRY_SCHEDULED", eventId: env.eventId });
  }

  private async apply(tx: Prisma.TransactionClient, orgId: string, env: Env) {
    const d = env.data;
    const held = env.type === "LabResultDeliveryHeld";
    await this.audit.record({
      orgId, actorId: "kiorex", action: held ? "report.kiorex_delivery_held" : "report.kiorex_delivery_resolved", entityType: "ReportVersion", entityId: String(d.reportId),
      meta: { holdId: d.holdId, orderId: d.orderId, reportVersion: d.reportVersion, ...(held ? { reasonCode: d.reasonCode, mergeId: d.mergeId ?? null, heldAt: d.heldAt } : { resolution: d.resolution, resolvedAt: d.resolvedAt }), eventId: env.eventId },
    }, tx);
    return { eventId: env.eventId };
  }
}
