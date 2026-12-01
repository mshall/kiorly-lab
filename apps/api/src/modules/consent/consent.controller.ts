import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody } from "../../common/zod";
import { ConsentService } from "./consent.service";

const Grant = z.object({ patientId: z.string().min(1), granteeOrgId: z.string().min(1), scopes: z.array(z.string()).min(1).max(5), expiresAt: z.string().datetime().optional(), source: z.string().max(40).optional(), purpose: z.string().max(40).optional() }).strict();

/** E19 consent ledger for lab-to-lab sharing (purpose-bound, expiring, revocable). Organisation-scoped. */
@ApiTags("consent")
@ApiBearerAuth()
@Controller("consent")
export class ConsentController {
  constructor(@Inject(ConsentService) private readonly svc: ConsentService) {}
  @Get("patients/:patientId") @Perm("consent.read") list(@CurrentUser() u: AuthUser, @Param("patientId") patientId: string) { return this.svc.list(u.orgId, patientId); }
  @Post("grants") @Perm("consent.manage") @ZBody(Grant) grant(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Grant>) { return this.svc.grant(u, b); }
  @Post("grants/:grantId/revoke") @Perm("consent.manage") revoke(@CurrentUser() u: AuthUser, @Param("grantId") grantId: string) { return this.svc.revoke(u, grantId); }
  @Get("status") @Perm("consent.read") status(@Query() _q: object) { return { enabled: this.svc.enabled(), purposes: ["LAB_REFERRAL"], scopes: ["demographics", "specimen", "results"] }; }
}
