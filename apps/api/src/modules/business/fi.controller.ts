import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { FI_FLAG, FiService } from "./fi.service";

const text = z.string().min(1).max(500);
const sources = z.array(z.object({ sourceType: text, sourceId: text }).strict()).max(50);
const Command = z.object({
  expectedVersion: z.number().int().positive(),
  command: z.discriminatedUnion("type", [
    z.object({ type: z.literal("investigate"), note: text.optional() }).strict(),
    z.object({ type: z.literal("analyze"), facts: z.array(text).max(20), causes: z.array(text).max(20) }).strict(),
    z.object({ type: z.literal("recommend"), recommendation: text }).strict(),
    z.object({ type: z.literal("approve") }).strict(),
    z.object({ type: z.literal("assign"), assigneeId: text, dueAt: z.string().datetime().optional() }).strict(),
    z.object({ type: z.literal("start") }).strict(),
    z.object({ type: z.literal("complete"), evidence: sources }).strict(),
    z.object({ type: z.literal("measure"), measurement: z.object({ method: text, direction: z.enum(["INCREASE", "DECREASE"]).optional(), baselineMinor: z.number().int().min(0), observedMinor: z.number().int().min(0), currency: z.string().regex(/^[A-Z]{3}$/), sources }).strict() }).strict(),
    z.object({ type: z.literal("verify") }).strict(),
    z.object({ type: z.literal("dismiss"), reason: text }).strict(),
    z.object({ type: z.literal("reopen"), reason: text }).strict(),
    z.object({ type: z.literal("compensate"), reason: text, compensation: text }).strict(),
  ]),
}).strict();
const Scenario = z.object({ change: z.record(z.string(), z.union([z.string(), z.number()])), assumptions: z.record(z.string(), z.number()).optional(), variationBps: z.number().int().optional(), periods: z.number().int().min(1).max(12).optional() }).strict();

/** Shared Financial Intelligence and Business Action Center (@kiorex/engines). Launch-locked OFF. */
@ApiTags("financial-intelligence")
@ApiBearerAuth()
@RequiresFlag(FI_FLAG)
@Controller("fi")
export class FiController {
  constructor(@Inject(FiService) private readonly fi: FiService) {}
  @Get("command-center") @Perm("fi.view") commandCenter(@CurrentUser() u: AuthUser, @Query() q: { from?: string; to?: string; branch?: string; locale?: string; currency?: string }) { return this.fi.commandCenter(u, q); }
  @Get("briefing") @Perm("fi.view") briefing(@CurrentUser() u: AuthUser, @Query() q: { cadence?: string; branch?: string; locale?: string }) { return this.fi.briefing(u, q); }
  @Post("simulate") @Perm("fi.view") @ZBody(Scenario) simulate(@CurrentUser() u: AuthUser, @Query() q: { from?: string; to?: string; branch?: string }, @Body() body: z.infer<typeof Scenario>) { return this.fi.simulate(u, q, body); }
  @Post("refresh") @Perm("fi.action.investigate") refresh(@CurrentUser() u: AuthUser, @Query() q: { from?: string; to?: string; branch?: string; currency?: string }) { return this.fi.refresh(u, q); }
  @Get("actions") @Perm("fi.view") list(@CurrentUser() u: AuthUser) { return this.fi.list(u); }
  @Get("actions/:id/events") @Perm("fi.view") events(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.fi.events(u, id); }
  // the engine checks the permission each command needs, maker-checker and the version
  @Post("actions/:id/commands") @Perm("fi.view") @ZBody(Command) command(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() body: z.infer<typeof Command>) { return this.fi.command(u, id, body); }
}
