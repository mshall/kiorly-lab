import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm, Public } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { SupplierLinkService } from "./supplier-link.service";

const Issue = z.object({ via: z.enum(["WHATSAPP", "EMAIL"]).optional() }).strict();
const Revoke = z.object({ reason: z.string().trim().min(3).max(200) }).strict();
const Decision = z.object({ decision: z.enum(["APPROVE", "REJECT"]), reason: z.string().max(500).optional() }).strict();

/** Buyer side of the supplier order link (contracts 1.45.0, flag lab.supplier_order_link, launch-locked OFF). */
@ApiTags("inventory")
@ApiBearerAuth()
@Controller("inventory/purchase-orders")
export class SupplierLinkController {
  constructor(@Inject(SupplierLinkService) private readonly links: SupplierLinkService) {}

  @Get(":id/supplier-link") @Perm("inventory.read")
  status(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.links.status(u.orgId, id); }
  /** Issue, or reissue (the previous link answers LINK_REVOKED from now on), and send it to the supplier. Whole-unit lines only. */
  @Post(":id/supplier-link") @Perm("inventory.manage") @ZBody(Issue)
  issue(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Issue>) { return this.links.issue(u, id, b.via); }
  @Post(":id/supplier-link/revoke") @HttpCode(200) @Perm("inventory.manage") @ZBody(Revoke)
  revoke(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Revoke>) { return this.links.revoke(u, id, b.reason); }
  /** A change proposal is approved or rejected by someone allowed to approve purchase orders. */
  @Post("supplier-responses/:responseId/decision") @HttpCode(200) @Perm("po.approve") @ZBody(Decision)
  decide(@CurrentUser() u: AuthUser, @Param("responseId") id: string, @Body() b: z.infer<typeof Decision>) { return this.links.decide(u, id, b.decision, b.reason); }
}

/**
 * Supplier side (contracts openapi/kiorly-supplier-order-link.v1.openapi.json): no session, the signed token is the only credential.
 * Never cached; the token (in the path) never leaks to another site through a referrer.
 */
@ApiTags("public")
@Public()
@Controller("public/supplier-orders")
export class SupplierLinkPublicController {
  constructor(@Inject(SupplierLinkService) private readonly links: SupplierLinkService) {}

  @Get(":token") @Header("Cache-Control", "no-store") @Header("Referrer-Policy", "no-referrer")
  view(@Param("token") token: string) { return this.links.view(token); }

  @Post(":token/responses") @HttpCode(200) @Header("Cache-Control", "no-store") @Header("Referrer-Policy", "no-referrer")
  respond(@Param("token") token: string, @Body() body: unknown) { return this.links.respond(token, body); }
}
