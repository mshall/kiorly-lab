import { BadRequestException, Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { LAB_CREDENTIAL_KINDS } from "./credential-rules";
import { CredentialsService } from "./credentials.service";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Register = z.object({ kind: z.enum(LAB_CREDENTIAL_KINDS), issuer: z.string().trim().min(2).max(120), number: z.string().trim().min(1).max(60), scope: z.string().trim().max(60).optional(), issuedOn: Day.optional(), expiresOn: Day.optional(), documentRef: z.string().max(200).optional() }).strict();
const Reason = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const ListQ = z.object({ staffId: z.string().max(60).optional(), status: z.enum(["UNVERIFIED", "VERIFIED", "REJECTED", "SUSPENDED", "REVOKED"]).optional() }).strict();
const q = <T extends z.ZodType>(schema: T, v: unknown): z.infer<T> => { const r = schema.safeParse(v ?? {}); if (!r.success) throw new BadRequestException({ code: "INVALID_INPUT", message: "A value in the request is malformed or out of range" }); return r.data; };

/** OB-27 staff credential register; flag lab.credential_register (launch-locked, OFF => 403 FEATURE_DISABLED). Admins (staff.manage) enter and verify. */
@ApiTags("credentials")
@ApiBearerAuth()
@Controller("credentials")
export class CredentialsController {
  constructor(@Inject(CredentialsService) private readonly svc: CredentialsService) {}
  @Get() @Perm("staff.manage") list(@CurrentUser() u: AuthUser, @Query() query: unknown) { return this.svc.list(u, q(ListQ, query)); }
  @Get("alerts") @Perm("staff.manage") alerts(@CurrentUser() u: AuthUser) { return this.svc.alerts(u); }
  /** Any signed-in staff member: their own credentials and the acts they may perform today. */
  @Get("mine") mine(@CurrentUser() u: AuthUser) { return this.svc.mine(u); }
  @Post("staff/:staffId") @Perm("staff.manage") @ZBody(Register) register(@CurrentUser() u: AuthUser, @Param("staffId") staffId: string, @Body() b: z.infer<typeof Register>) { return this.svc.register(u, staffId, b); }
  @Post(":id/verify") @Perm("staff.manage") verify(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.verify(u, id); }
  @Post(":id/reject") @Perm("staff.manage") @ZBody(Reason) reject(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reason>) { return this.svc.reject(u, id, b.reason); }
  @Post(":id/revoke") @Perm("staff.manage") @ZBody(Reason) revoke(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reason>) { return this.svc.revoke(u, id, b.reason); }
}
