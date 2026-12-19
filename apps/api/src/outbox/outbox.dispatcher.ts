import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { appConfig } from "../config/app-config";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { CLINIC_TARGET_PREFIX } from "./outbox.service";
import { WebhookTransport } from "./webhook-transport";

export const MAX_ATTEMPTS = 10;
/** Events that share report content with the ordering clinic: re-checked against the order's consent at dispatch. */
const CONSENT_BOUND = new Set(["LabResultReleased", "LabStructuredResultsShared"]); // G-XP-05: the clinic copy of the values follows the import consent at dispatch
const FOLLOWS_A_RELEASE = new Set(["LabReportCorrected", "LabReportRevoked"]);

/**
 * At-least-once delivery with exponential backoff. Receivers de-duplicate on the envelope eventId.
 * G-P0-01: rows are taken in insert order (`seq`); a row with an ordering key waits while an earlier row of the same key and target is undelivered
 * (pending, or a dead letter), so a correction or revocation never overtakes the release it refers to. After MAX_ATTEMPTS a row is a dead letter (FAILED,
 * `deadLetteredAt`): it holds its order's later events until an authorised person replays it (ops/outbox/replay, audited).
 */
@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(OutboxDispatcher.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WebhookTransport) readonly transport: WebhookTransport,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    if (appConfig.timersEnabled()) {
      this.timer = setInterval(() => void this.dispatchDue().catch((e) => this.log.warn(`outbox sweep failed: ${(e as Error).message}`)), Math.max(250, Number(process.env.OUTBOX_POLL_INTERVAL_MS ?? 10_000) || 10_000)); // 10 s by default; a private test stack sets OUTBOX_POLL_INTERVAL_MS
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** True when an earlier row of the same order and target is undelivered (pending, or a dead letter waiting for replay). */
  private async waitsForPredecessor(r: { orderingKey: string | null; target: string; seq: bigint }): Promise<boolean> {
    if (!r.orderingKey) return false;
    const earlier = await this.prisma.outboxEvent.findFirst({ where: { orderingKey: r.orderingKey, target: r.target, seq: { lt: r.seq }, status: { in: ["PENDING", "FAILED"] } }, select: { id: true } });
    return Boolean(earlier);
  }

  /** A clinic row that shares report content goes out only while the order still carries the clinic-import consent (it may be withdrawn after release). */
  private async consentWithdrawn(r: { orgId: string; type: string; target: string; orderingKey: string | null }): Promise<boolean> {
    if (!r.target.startsWith(CLINIC_TARGET_PREFIX) || !CONSENT_BOUND.has(r.type) || !r.orderingKey) return false;
    const order = await this.prisma.labOrder.findFirst({ where: { id: r.orderingKey.slice("order:".length), orgId: r.orgId }, select: { consentShareChannels: true } });
    return !order || !order.consentShareChannels.some((c) => c === "KIORLY_CLINIC_IMPORT" || c === "KIORLY_NURSE_IMPORT");
  }

  /** A correction or revocation notice to a clinic follows a release that clinic actually received; if that release was suppressed, the notice is too. */
  private async noDeliveredRelease(r: { orgId: string; type: string; target: string; orderingKey: string | null }): Promise<boolean> {
    if (!r.target.startsWith(CLINIC_TARGET_PREFIX) || !FOLLOWS_A_RELEASE.has(r.type) || !r.orderingKey) return false;
    return !(await this.prisma.outboxEvent.findFirst({ where: { orgId: r.orgId, target: r.target, orderingKey: r.orderingKey, type: "LabResultReleased", status: "SENT" }, select: { id: true } }));
  }

  async dispatchDue(now = new Date(), limit = 50): Promise<{ sent: number; failed: number }> {
    // Rows that wait for an undelivered predecessor are left out of the batch itself: otherwise an order held by a dead letter would fill the window and starve every other order.
    const due = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM "OutboxEvent" e
      WHERE e.status = 'PENDING' AND e."nextAttemptAt" <= ${now}
        AND (e."orderingKey" IS NULL OR NOT EXISTS (
          SELECT 1 FROM "OutboxEvent" p
          WHERE p."orderingKey" = e."orderingKey" AND p.target = e.target AND p.seq < e.seq AND p.status IN ('PENDING', 'FAILED')))
      ORDER BY e.seq ASC LIMIT ${limit}`;
    const rows = due.length ? await this.prisma.outboxEvent.findMany({ where: { id: { in: due.map((d) => d.id) } }, orderBy: { seq: "asc" } }) : [];
    let sent = 0;
    let failed = 0;
    let budget = limit;
    for (let i = 0; i < rows.length && budget > 0; i++) {
      const r = rows[i]!;
      budget--;
      if (await this.waitsForPredecessor(r)) continue; // not an attempt: the row keeps its place and its budget
      // E39-G1: claim with a lease so parallel dispatchers (two instances, overlapping sweeps) cannot deliver the same event; a crash lets the lease expire. OUTBOX_CLAIM_LEASE=off restores the old behaviour.
      if ((process.env.OUTBOX_CLAIM_LEASE ?? "").trim().toLowerCase() !== "off") {
        const claim = await this.prisma.outboxEvent.updateMany({ where: { id: r.id, status: "PENDING", nextAttemptAt: { lte: now } }, data: { nextAttemptAt: new Date(now.getTime() + 120_000) } });
        if (claim.count === 0) continue;
      }
      const suppress = (await this.consentWithdrawn(r)) ? "CONSENT_WITHDRAWN" : (await this.noDeliveredRelease(r)) ? "NO_PRIOR_DELIVERY" : null;
      if (suppress) {
        await this.prisma.$transaction(async (tx) => {
          await tx.outboxEvent.update({ where: { id: r.id }, data: { status: "SUPPRESSED", lastError: suppress } });
          await this.audit.record({ orgId: r.orgId, actorId: null, action: suppress === "CONSENT_WITHDRAWN" ? "outbox.suppressed_no_consent" : "outbox.suppressed_no_prior_delivery", entityType: "OutboxEvent", entityId: r.id, meta: { type: r.type, target: r.target } }, tx);
        });
        continue;
      }
      const res = await this.transport.deliver({ orgId: r.orgId, body: JSON.stringify(r.payload), eventId: r.eventId ?? r.id, eventType: r.type, target: r.target });
      if (res.deferred) {
        // marketplace circuit open: not an attempt, the row keeps its budget and is looked at again after the breaker's cool-down
        await this.prisma.outboxEvent.update({ where: { id: r.id }, data: { nextAttemptAt: new Date(now.getTime() + 30_000), lastError: "marketplace unavailable (circuit open)" } });
        continue;
      }
      if (res.ok) {
        await this.prisma.outboxEvent.update({ where: { id: r.id }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
        sent++;
        // continue down the same order's chain in this sweep (its next row was held back by this one)
        if (r.orderingKey) {
          const next = await this.prisma.outboxEvent.findFirst({ where: { orderingKey: r.orderingKey, target: r.target, seq: { gt: r.seq }, status: "PENDING", nextAttemptAt: { lte: now } }, orderBy: { seq: "asc" } });
          if (next && !rows.some((x) => x.id === next.id)) rows.splice(i + 1, 0, next);
        }
      } else {
        const attempts = r.attempts + 1;
        const dead = attempts >= MAX_ATTEMPTS;
        await this.prisma.outboxEvent.update({
          where: { id: r.id },
          data: {
            attempts,
            lastError: (res.error ?? `HTTP ${res.status}`).slice(0, 500),
            status: dead ? "FAILED" : "PENDING",
            ...(dead ? { deadLetteredAt: new Date() } : {}),
            nextAttemptAt: new Date(now.getTime() + Math.min(2 ** attempts * 5_000, 15 * 60_000)),
          },
        });
        failed++;
      }
    }
    return { sent, failed };
  }
}
