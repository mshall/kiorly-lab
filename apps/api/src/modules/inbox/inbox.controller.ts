import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { InboxService } from "./inbox.service";

const Sim = z.object({ from: z.string().min(6).max(24), text: z.string().min(1).max(2000), name: z.string().max(120).optional() }).strict();
const Reply = z.object({ text: z.string().min(1).max(1000) }).strict();
const Upd = z.object({ status: z.enum(["OPEN", "SNOOZED", "CLOSED"]).optional(), assignedTo: z.string().nullable().optional(), patientId: z.string().nullable().optional() }).strict();

@ApiTags("inbox")
@ApiBearerAuth()
@Controller("inbox")
export class InboxController {
  constructor(@Inject(InboxService) private readonly svc: InboxService) {}
  @Get("conversations") @Perm("queue.manage") list(@CurrentUser() u: AuthUser, @Query("status") s?: string) { return this.svc.list(u, s); }
  @Get("conversations/:id") @Perm("queue.manage") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.get(u, id); }
  @Put("conversations/:id") @Perm("queue.manage") @ZBody(Upd) upd(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Upd>) { return this.svc.update(u, id, b); }
  @Post("conversations/:id/reply") @Perm("queue.manage") @ZBody(Reply) reply(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reply>) { return this.svc.reply(u, id, b.text); }
  @Post("simulate-inbound") @Perm("settings.manage") @ZBody(Sim) sim(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Sim>) { return this.svc.simulateInbound(u, b); }
}
