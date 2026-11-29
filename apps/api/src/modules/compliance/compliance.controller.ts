import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { FacilityService } from "./facility.service";
import { ParticipationService } from "./participation.service";
import { PolicyService } from "./policy.service";

const Facility = z.object({ labId: z.string().nullable().optional(), licenceAuthority: z.string().min(2).max(200).optional(), licenceNo: z.string().min(2).max(100).optional(), licenceIssuedAt: z.string().datetime().optional(), licenceExpiresAt: z.string().datetime().optional(), directorName: z.string().min(2).max(200).optional(), directorLicenceNo: z.string().min(2).max(100).optional(), directorLicenceExpiresAt: z.string().datetime().optional(), licenceEvidenceRef: z.string().min(3).max(300).optional() }).strict();
const Submit = z.object({ labId: z.string().nullable().optional() }).strict();
const Accreditation = z.object({ scope: z.enum(["FACILITY", "BRANCH", "TEST_SCOPE"]), labId: z.string().optional(), body: z.string().min(2).max(200), standard: z.string().min(2).max(100), certificateNo: z.string().min(2).max(100), testCodes: z.array(z.string().min(1).max(64)).max(200).optional(), issuedAt: z.string().datetime().optional(), expiresAt: z.string().datetime(), evidenceRef: z.string().max(300).optional() }).strict();
const Switches = z.object({ marketplace: z.boolean().optional(), verificationNetwork: z.boolean().optional(), b2bReferral: z.boolean().optional() }).strict();
const Rule = z.object({ kind: z.enum(["RESTRICTED_TEST", "HOME_COLLECTION_ALLOWED", "RETENTION", "CRITICAL_WINDOW"]), subjectKey: z.string().min(1).max(64), value: z.record(z.string(), z.unknown()), effectiveFrom: z.string().datetime().optional(), effectiveTo: z.string().datetime().nullable().optional(), source: z.string().max(300).optional(), note: z.string().max(500).optional() }).strict();
const Reject = z.object({ note: z.string().max(500).optional() }).strict();

/** L-P0-2 / L-P0-3 / D-L05 (ADR-087). Staff routes plus the signed platform routes that decide verification. */
@ApiTags("compliance")
@Controller()
export class ComplianceController {
  constructor(
    @Inject(FacilityService) private readonly facility: FacilityService,
    @Inject(ParticipationService) private readonly participation: ParticipationService,
    @Inject(PolicyService) private readonly policy: PolicyService,
  ) {}

  @ApiBearerAuth() @Get("facility") @Perm("dashboard.read") get(@CurrentUser() u: AuthUser) { return this.facility.get(u.orgId); }
  @ApiBearerAuth() @Put("facility") @Perm("settings.manage") @ZBody(Facility) put(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Facility>) { return this.facility.upsert(u, b); }
  @ApiBearerAuth() @Post("facility/submit") @Perm("settings.manage") @ZBody(Submit) submit(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Submit>) { return this.facility.submit(u, b.labId ?? null); }
  @ApiBearerAuth() @Post("facility/accreditations") @Perm("settings.manage") @ZBody(Accreditation) acc(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Accreditation>) { return this.facility.addAccreditation(u, b); }
  @ApiBearerAuth() @Get("facility/:id/history") @Perm("audit.read") history(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.facility.events(u.orgId, id); }

  @ApiBearerAuth() @Get("participation") @Perm("dashboard.read") getParticipation(@CurrentUser() u: AuthUser) { return this.participation.get(u.orgId); }
  @ApiBearerAuth() @Put("participation") @Perm("settings.manage") @ZBody(Switches) setParticipation(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Switches>) { return this.participation.set(u, b); }

  @ApiBearerAuth() @Get("policy/rules") @Perm("settings.manage") rules(@CurrentUser() u: AuthUser, @Query() q: { kind?: string; status?: string }) { return this.policy.list(u.orgId, q); }
  @ApiBearerAuth() @Post("policy/rules") @Perm("settings.manage") @ZBody(Rule) propose(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Rule>) { return this.policy.propose(u, b as never); }
  @ApiBearerAuth() @Post("policy/rules/:id/approve") @Perm("settings.manage") approve(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.policy.approve(u, id); }
  @ApiBearerAuth() @Post("policy/rules/:id/reject") @Perm("settings.manage") @ZBody(Reject) reject(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reject>) { return this.policy.reject(u, id, b.note); }
}
