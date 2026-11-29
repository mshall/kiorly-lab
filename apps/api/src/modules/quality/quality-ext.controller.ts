import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { QualityExtService } from "./quality-ext.service";

const Audit = z.object({ title: z.string().min(3).max(160), scope: z.string().min(3).max(500), plannedAt: z.string().datetime(), auditorId: z.string() }).strict();
const Finding = z.object({ clause: z.string().min(1).max(40), severity: z.enum(["MAJOR", "MINOR", "OBSERVATION"]), description: z.string().min(5).max(2000) }).strict();
const Done = z.object({ summary: z.string().min(5).max(2000) }).strict();
const Review = z.object({ heldAt: z.string().datetime(), attendees: z.array(z.string().min(2).max(120)).min(2).max(30), decisions: z.string().min(5).max(5000), actions: z.array(z.object({ title: z.string().min(3).max(160), description: z.string().min(3).max(1000) }).strict()).max(20).optional() }).strict();
const Assess = z.object({ staffId: z.string(), competency: z.string().min(2).max(60), result: z.enum(["COMPETENT", "NOT_YET_COMPETENT"]), validUntil: z.string().datetime().optional(), note: z.string().max(300).optional() }).strict();
const Evidence = z.object({ clause: z.string().min(1).max(40), title: z.string().min(3).max(160), evidenceRef: z.string().min(2).max(300), ownerId: z.string().optional(), validUntil: z.string().datetime().optional() }).strict();

/** Quality completion (ADR-090). */
@ApiTags("quality")
@ApiBearerAuth()
@Controller("quality")
export class QualityExtController {
  constructor(@Inject(QualityExtService) private readonly svc: QualityExtService) {}
  @Get("audits") @Perm("quality.read") audits(@CurrentUser() u: AuthUser) { return this.svc.listAudits(u.orgId); }
  @Post("audits") @Perm("quality.manage") @ZBody(Audit) plan(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Audit>) { return this.svc.planAudit(u, b); }
  @Post("audits/:id/start") @Perm("quality.log") start(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.startAudit(u, id); }
  @Post("audits/:id/findings") @Perm("quality.log") @ZBody(Finding) finding(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Finding>) { return this.svc.addFinding(u, id, b); }
  @Post("audits/:id/complete") @Perm("quality.log") @ZBody(Done) complete(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Done>) { return this.svc.completeAudit(u, id, b.summary); }
  @Get("management-reviews/inputs") @Perm("quality.read") inputs(@CurrentUser() u: AuthUser) { return this.svc.reviewInputs(u.orgId); }
  @Get("management-reviews") @Perm("quality.read") reviews(@CurrentUser() u: AuthUser) { return this.svc.listReviews(u.orgId); }
  @Post("management-reviews") @Perm("quality.manage") @ZBody(Review) hold(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Review>) { return this.svc.holdReview(u, b); }
  @Get("competency") @Perm("quality.read") matrix(@CurrentUser() u: AuthUser) { return this.svc.competencyMatrix(u.orgId); }
  @Post("competency") @Perm("quality.manage") @ZBody(Assess) assess(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Assess>) { return this.svc.assess(u, b); }
  @Post("accreditation/evidence") @Perm("quality.manage") @ZBody(Evidence) evidence(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Evidence>) { return this.svc.addEvidence(u, b); }
  @Get("accreditation/coverage") @Perm("quality.read") coverage(@CurrentUser() u: AuthUser, @Query("required") required?: string) { return this.svc.coverage(u.orgId, (required ?? "").split(",").map((s) => s.trim()).filter(Boolean)); }
}
