import { Body, Controller, Get, Inject, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentUser, Perm } from "../auth/decorators";
import type { AuthUser } from "../auth/auth.types";
import { AuditService } from "../audit/audit.service";
import { ZBody } from "../common/zod";
import { InboundInboxService } from "./inbound-inbox.service";

const Replay = z.object({ consumer: z.string().min(1).max(80), eventIds: z.array(z.string().min(1).max(200)).min(1).max(50) }).strict();

/** E46 operator view of the inbound inbox: state per consumer, the dead letters, and a controlled replay. Organisation-scoped; replay is audited. */
@ApiTags("ops")
@ApiBearerAuth()
@Controller("ops/inbox")
export class InboundInboxController {
  constructor(@Inject(InboundInboxService) private readonly inbox: InboundInboxService, @Inject(AuditService) private readonly audit: AuditService) {}

  @Get() @Perm("ops.inbox.read") list(@CurrentUser() u: AuthUser, @Query() q: { state?: string; consumer?: string; limit?: string }) {
    return this.inbox.list(u.orgId, { state: q.state, consumer: q.consumer, limit: q.limit ? Number(q.limit) : undefined });
  }
  @Get("summary") @Perm("ops.inbox.read") summary(@CurrentUser() u: AuthUser) { return this.inbox.summary(u.orgId); }

  @Post("replay") @Perm("ops.inbox.replay") @ZBody(Replay)
  async replay(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Replay>) {
    const results = await this.inbox.replay(u.orgId, b.consumer, b.eventIds);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inbox.replay", entityType: "InboxEvent", entityId: b.consumer, meta: { consumer: b.consumer, requested: b.eventIds.length, outcomes: results.map((r) => r.outcome) } });
    return { results };
  }
}
