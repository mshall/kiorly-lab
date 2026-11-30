import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { ChainFinanceService } from "./chain-finance.service";
import { ProcurementService } from "./procurement.service";

const Toggle = z.object({ enabled: z.boolean() }).strict();
const Create = z.object({ labId: z.string().optional(), note: z.string().max(500).optional(), lines: z.array(z.object({ itemId: z.string(), qty: z.coerce.number().positive().max(1_000_000) }).strict()).min(1).max(100) }).strict();
const Approve = z.object({ note: z.string().max(300).optional() }).strict();
const Reject = z.object({ reason: z.string().min(5).max(300) }).strict();
const Order = z.object({ requestIds: z.array(z.string()).min(1).max(100).optional(), labId: z.string().optional() }).strict();

/** Central procurement across branches and the consolidated accounting summary (L-P1-11, second half). Switch default OFF. */
@ApiTags("procurement")
@ApiBearerAuth()
@Controller()
export class ProcurementController {
  constructor(@Inject(ProcurementService) private readonly svc: ProcurementService, @Inject(ChainFinanceService) private readonly chain: ChainFinanceService) {}

  @Get("chain-management/settings") @Perm("dashboard.read") status(@CurrentUser() u: AuthUser) { return this.svc.status(u.orgId); }
  @Put("chain-management/settings") @Perm("settings.manage") @ZBody(Toggle) set(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Toggle>) { return this.svc.setEnabled(u, b.enabled); }

  @Get("procurement/requests") @Perm("inventory.read") list(@CurrentUser() u: AuthUser, @Query() q: { status?: string; labId?: string }) { return this.svc.list(u, q); }
  @Post("procurement/requests") @Perm("inventory.manage") @ZBody(Create) create(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Create>) { return this.svc.create(u, b); }
  @Get("procurement/requests/:id") @Perm("inventory.read") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.get(u, id); }
  @Post("procurement/requests/:id/submit") @Perm("inventory.manage") submit(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.submit(u, id); }
  @Post("procurement/requests/:id/approve") @Perm("procurement.approve") @ZBody(Approve) approve(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Approve>) { return this.svc.approve(u, id, b.note); }
  @Post("procurement/requests/:id/reject") @Perm("procurement.approve") @ZBody(Reject) reject(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reject>) { return this.svc.reject(u, id, b.reason); }
  @Post("procurement/requests/:id/cancel") @Perm("inventory.manage") cancel(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.cancel(u, id); }
  @Get("procurement/consolidated") @Perm("procurement.approve") consolidated(@CurrentUser() u: AuthUser) { return this.svc.consolidated(u); }
  @Post("procurement/order") @Perm("procurement.approve") @ZBody(Order) order(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Order>) { return this.svc.orderApproved(u, b); }

  @Get("reports/accounting-consolidated") @Perm("billing.read") accounting(@CurrentUser() u: AuthUser, @Query() q: { from?: string; to?: string }) { return this.chain.summary(u, q); }
}
