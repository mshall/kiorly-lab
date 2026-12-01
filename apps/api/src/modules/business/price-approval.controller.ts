import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { PriceApprovalService } from "./price-approval.service";

const Policy = z.object({ enabled: z.boolean() }).strict();

/** E24 price-change approval. Proposals come from the existing PUT price-lists/:id/prices (parked while the policy is on). */
@ApiTags("billing")
@ApiBearerAuth()
@Controller("price-approvals")
export class PriceApprovalController {
  constructor(@Inject(PriceApprovalService) private readonly svc: PriceApprovalService) {}
  @Get("policy") @Perm("billing.read") policy(@CurrentUser() u: AuthUser) { return this.svc.policy(u.orgId); }
  @Put("policy") @Perm("price.approve") @ZBody(Policy) setPolicy(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Policy>) { return this.svc.setPolicy(u, b.enabled); }
  @Get("requests") @Perm("billing.read") list(@CurrentUser() u: AuthUser, @Query() q: { state?: string }) { return this.svc.list(u.orgId, q); }
  @Post("requests/:id/approve") @Perm("price.approve") approve(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.approve(u, id); }
  @Post("requests/:id/reject") @Perm("price.approve") reject(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.reject(u, id); }
}
