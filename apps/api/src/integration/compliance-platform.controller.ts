import { Controller, Get, HttpCode, Inject, NotFoundException, Post, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import type { AuthedRequest } from "../auth/auth.types";
import { z } from "../common/zod";
import { FacilityService } from "../modules/compliance/facility.service";
import { ParticipationService } from "../modules/compliance/participation.service";
import { IntegrationAuthService } from "./integration-auth.service";

const Decision = z.object({ labId: z.string().nullable().optional(), action: z.enum(["APPROVE", "REJECT", "SUSPEND", "REINSTATE", "REVOKE"]), reviewerRef: z.string().min(2).max(120), approverRef: z.string().min(2).max(120).optional(), note: z.string().max(500).optional(), validUntil: z.string().datetime().optional() }).strict();
const AccDecision = z.object({ accreditationId: z.string(), action: z.enum(["VERIFY", "REJECT"]), reviewerRef: z.string().min(2).max(120), evidenceRef: z.string().max(300).optional() }).strict();

/** ADR-087: the platform (Kiorex operations, marketplace client) reads a lab's verification status and decides it. Two different reviewer references are needed to approve. */
@ApiTags("integration")
@Controller("integration/v1/facility")
export class CompliancePlatformController {
  constructor(@Inject(IntegrationAuthService) private readonly auth: IntegrationAuthService, @Inject(FacilityService) private readonly facility: FacilityService, @Inject(ParticipationService) private readonly participation: ParticipationService) {}
  private async platform(req: AuthedRequest) { const c = await this.auth.authenticate(req); if (c.source !== "KIOREX_BOOKING") throw new NotFoundException({ code: "NOT_AVAILABLE_FOR_CLIENT" }); return c; }
  @Public() @Get() async status(@Req() req: AuthedRequest) { const c = await this.platform(req); return { facilities: await this.facility.get(c.orgId), participation: (await this.participation.get(c.orgId)).switches }; }
  @Public() @Post("decision") @HttpCode(200) async decide(@Req() req: AuthedRequest & { body: unknown }) { const c = await this.platform(req); return this.facility.decide(c.orgId, Decision.parse(req.body)); }
  @Public() @Post("accreditation-decision") @HttpCode(200) async accreditation(@Req() req: AuthedRequest & { body: unknown }) { const c = await this.platform(req); return this.facility.decideAccreditation(c.orgId, AccDecision.parse(req.body)); }
}
