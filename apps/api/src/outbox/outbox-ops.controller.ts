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
