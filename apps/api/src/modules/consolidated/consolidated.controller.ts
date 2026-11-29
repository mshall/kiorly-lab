import { Body, Controller, Get, Header, Inject, Param, Post, Put, Query, Res, StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { ConsolidatedService } from "./consolidated.service";

const Sched = z.object({ name: z.string().min(3).max(120), frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]), recipients: z.array(z.string().email()).min(1).max(20) }).strict();
const Active = z.object({ active: z.boolean() }).strict();

/** Multi-branch consolidated report and scheduled CSV export (ADR-090). */
@ApiTags("reports")
@ApiBearerAuth()
@Controller()
export class ConsolidatedController {
  constructor(@Inject(ConsolidatedService) private readonly svc: ConsolidatedService) {}
  @Get("reports/consolidated") @Perm("analytics.read") async get(@CurrentUser() u: AuthUser, @Query() q: { from?: string; to?: string; format?: string }, @Res({ passthrough: true }) res: Response) {
    const { from, to } = this.svc.parse(q.from, q.to);
    const rep = await this.svc.consolidated(u.orgId, u.labIds, from, to);
    if (q.format === "csv") { res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", 'attachment; filename="consolidated.csv"'); return new StreamableFile(Buffer.from(this.svc.csv(rep), "utf8")); }
    return rep;
  }
  @Get("scheduled-reports") @Perm("analytics.read") list(@CurrentUser() u: AuthUser) { return this.svc.list(u.orgId); }
  @Post("scheduled-reports") @Perm("exports.run") @ZBody(Sched) create(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Sched>) { return this.svc.schedule(u, b); }
  @Put("scheduled-reports/:id/active") @Perm("exports.run") @ZBody(Active) active(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Active>) { return this.svc.setActive(u, id, b.active); }
  @Post("scheduled-reports/run-due") @Perm("exports.run") runDue(@CurrentUser() u: AuthUser) { return this.svc.runDue(new Date(), { orgId: u.orgId }); }
  @Get("scheduled-reports/runs/:id/download") @Perm("analytics.read") @Header("Cache-Control", "no-store") async download(@CurrentUser() u: AuthUser, @Param("id") id: string, @Res({ passthrough: true }) res: Response) {
    const f = await this.svc.download(u.orgId, id);
    res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", `attachment; filename="${f.name}"`);
    return new StreamableFile(f.data);
  }
}
