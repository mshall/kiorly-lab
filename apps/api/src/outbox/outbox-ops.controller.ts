import { Body, Controller, Get, Inject, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentUser, Perm } from "../auth/decorators";
import type { AuthUser } from "../auth/auth.types";
import { AuditService } from "../audit/audit.service";
import { ZBody } from "../common/zod";
import { PrismaService } from "../prisma/prisma.service";

const Replay = z.object({ ids: z.array(z.string().min(1).max(200)).min(1).max(50), reason: z.string().trim().min(5).max(300) }).strict();

/**
 * G-P0-01 / E46 operator view of the OUTBOUND outbox: the dead letters (attempt budget spent) and a controlled replay. Organisation-scoped (a row of another
 * organisation is NOT_FOUND), owner and lab director only (the same `ops.inbox.*` permissions as the inbound inbox), a reason is required, every replay is
 * audited. The list never shows the payload. A replay puts the row back to PENDING with a fresh budget; the consumer still de-duplicates on the event id.
 */
@ApiTags("ops")
@ApiBearerAuth()
@Controller("ops/outbox")
export class OutboxOpsController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  @Get("dead-letters") @Perm("ops.inbox.read")
  async deadLetters(@CurrentUser() u: AuthUser, @Query() q: { limit?: string }) {
    const take = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
    const rows = await this.prisma.outboxEvent.findMany({
      where: { orgId: u.orgId, status: "FAILED" }, orderBy: { seq: "asc" }, take,
      select: { id: true, eventId: true, type: true, target: true, aggregateType: true, aggregateId: true, orderingKey: true, sequence: true, attempts: true, lastError: true, occurredAt: true, deadLetteredAt: true, replayCount: true },
    });
    return rows;
  }

  /**
   * Orders whose events are held (G-P0-01 ordering): the undelivered head row per order and target, with how many later rows wait behind it. A head that keeps
   * failing (for example a wrong callback path) shows here long before it is a dead letter. No payload; own organisation only.
   */
  @Get("blocked") @Perm("ops.inbox.read")
  async blocked(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.$queryRaw<{ id: string; orderingKey: string; target: string; type: string; status: string; attempts: number; lastError: string | null; waiting: bigint }[]>`
      SELECT h.id, h."orderingKey", h.target, h.type, h.status::text AS status, h.attempts, h."lastError",
             (SELECT count(*) FROM "OutboxEvent" w WHERE w."orderingKey" = h."orderingKey" AND w.target = h.target AND w.seq > h.seq AND w.status = 'PENDING') AS waiting
      FROM "OutboxEvent" h
      WHERE h."orgId" = ${u.orgId} AND h."orderingKey" IS NOT NULL AND (h.status = 'FAILED' OR (h.status = 'PENDING' AND h.attempts > 0))
        AND NOT EXISTS (SELECT 1 FROM "OutboxEvent" p WHERE p."orderingKey" = h."orderingKey" AND p.target = h.target AND p.seq < h.seq AND p.status IN ('PENDING', 'FAILED'))
      ORDER BY h.seq ASC LIMIT 200`;
    return rows.map((r) => ({ headId: r.id, orderingKey: r.orderingKey, target: r.target, headType: r.type, headStatus: r.status, attempts: r.attempts, lastError: r.lastError, waiting: Number(r.waiting) }));
  }

  @Get("summary") @Perm("ops.inbox.read")
  async summary(@CurrentUser() u: AuthUser) {
    const groups = await this.prisma.outboxEvent.groupBy({ by: ["status"], where: { orgId: u.orgId }, _count: { _all: true } });
    return Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
  }

  @Post("replay") @Perm("ops.inbox.replay") @ZBody(Replay)
  async replay(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Replay>) {
    const results: { id: string; outcome: "REQUEUED" | "NOT_FOUND" | "NOT_DEAD" }[] = [];
    for (const id of [...new Set(b.ids)]) {
      const outcome = await this.prisma.$transaction(async (tx) => {
        const row = await tx.outboxEvent.findFirst({ where: { id, orgId: u.orgId }, select: { id: true, status: true, type: true, target: true } });
        if (!row) return "NOT_FOUND" as const;
        const upd = await tx.outboxEvent.updateMany({
          where: { id, orgId: u.orgId, status: "FAILED" },
          data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), replayCount: { increment: 1 }, lastReplayedAt: new Date(), lastReplayedBy: u.staffId },
        });
        if (upd.count === 0) return "NOT_DEAD" as const;
        await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "outbox.replay", entityType: "OutboxEvent", entityId: id, meta: { type: row.type, target: row.target, reason: b.reason } }, tx);
        return "REQUEUED" as const;
      });
      results.push({ id, outcome });
    }
    return { results };
  }
}
