import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { InventoryExtService } from "./inventory-ext.service";

const Stab = z.object({ days: z.number().int().min(1).max(3650).nullable() }).strict();
const Recall = z.object({ itemId: z.string(), lotNumbers: z.array(z.string().min(1).max(60)).min(1).max(50), reason: z.string().min(5).max(300), source: z.string().max(200).optional() }).strict();
const Rel = z.object({ note: z.string().min(10).max(300) }).strict();
const Ret = z.object({ lotId: z.string(), qty: z.number().positive().max(1_000_000), reason: z.string().min(3).max(300) }).strict();
const Credit = z.object({ amount: z.number().min(0).max(100_000_000) }).strict();
const Disp = z.object({ lotId: z.string(), toLabId: z.string(), qty: z.number().positive().max(1_000_000), note: z.string().max(300).optional() }).strict();

/** Inventory completion (ADR-090). */
@ApiTags("inventory")
@ApiBearerAuth()
@Controller("inventory")
export class InventoryExtController {
  constructor(@Inject(InventoryExtService) private readonly svc: InventoryExtService) {}
  @Put("items/:id/opened-stability") @Perm("inventory.manage") @ZBody(Stab) stab(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Stab>) { return this.svc.setStability(u, id, b.days); }
  @Post("lots/:id/open") @Perm("inventory.manage") open(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.openLot(u, id); }
  @Post("lots/:id/release-quarantine") @Perm("inventory.manage") @ZBody(Rel) release(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Rel>) { return this.svc.releaseLot(u, id, b.note); }
  @Get("recalls") @Perm("inventory.read") recalls(@CurrentUser() u: AuthUser) { return this.svc.listRecalls(u.orgId); }
  @Post("recalls") @Perm("inventory.manage") @ZBody(Recall) recall(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Recall>) { return this.svc.createRecall(u, b); }
  @Get("recalls/:id/impact") @Perm("inventory.read") impact(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.impact(u.orgId, id); }
  @Post("recalls/:id/close") @Perm("inventory.manage") close(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.closeRecall(u, id); }
  @Get("supplier-returns") @Perm("inventory.read") returns(@CurrentUser() u: AuthUser) { return this.svc.returns(u.orgId); }
  @Post("supplier-returns") @Perm("inventory.manage") @ZBody(Ret) ret(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Ret>) { return this.svc.returnToSupplier(u, b); }
  @Post("supplier-returns/:id/credit") @Perm("inventory.manage") @ZBody(Credit) credit(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Credit>) { return this.svc.creditReturn(u, id, b.amount); }
  @Get("transfers") @Perm("inventory.read") transfers(@CurrentUser() u: AuthUser, @Query("status") s?: string) { return this.svc.transfers(u.orgId, s); }
  @Post("transfers") @Perm("inventory.manage") @ZBody(Disp) dispatch(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Disp>) { return this.svc.dispatch(u, b); }
  @Post("transfers/:id/receive") @Perm("inventory.manage") receive(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.receiveTransfer(u, id); }
  @Post("transfers/:id/cancel") @Perm("inventory.manage") cancel(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.cancelTransfer(u, id); }
}
