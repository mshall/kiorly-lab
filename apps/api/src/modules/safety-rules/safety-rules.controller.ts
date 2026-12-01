import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody } from "../../common/zod";
import { SafetyRulesService } from "./safety-rules.service";

const Draft = z.object({ kind: z.enum(["CRITICAL_VALUE", "DELTA_CHECK"]), analyteId: z.string().min(1), payload: z.record(z.string(), z.unknown()), reason: z.string().min(3).max(500) }).strict();
const Approve = z.object({ note: z.string().max(500).optional() }).strict();
const Reject = z.object({ reason: z.string().min(3).max(500) }).strict();

/** E22 maker-checker for the critical-value and delta-check rules. A draft never fires; an approved version, approved by a different clinical user, does. */
@ApiTags("safety-rules")
@ApiBearerAuth()
@Controller("safety-rules")
export class SafetyRulesController {
  constructor(@Inject(SafetyRulesService) private readonly svc: SafetyRulesService) {}
  @Get("status") @Perm("safety.rules.read") status(@CurrentUser() u: AuthUser) { return this.svc.status(u.orgId); }
  @Get() @Perm("safety.rules.read") list(@CurrentUser() u: AuthUser, @Query() q: { kind?: string; analyteId?: string; state?: string }) { return this.svc.list(u.orgId, q); }
  @Post() @Perm("safety.rules.propose") @ZBody(Draft) draft(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Draft>) { return this.svc.draft(u, b as never); }
  @Post("baseline") @Perm("safety.rules.approve") baseline(@CurrentUser() u: AuthUser) { return this.svc.baseline(u); }
  @Post(":id/approve") @Perm("safety.rules.approve") @ZBody(Approve) approve(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Approve>) { return this.svc.approve(u, id, b.note); }
  @Post(":id/reject") @Perm("safety.rules.approve") @ZBody(Reject) reject(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reject>) { return this.svc.reject(u, id, b.reason); }
  @Post(":id/withdraw") @Perm("safety.rules.propose") withdraw(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.withdraw(u, id); }
}
