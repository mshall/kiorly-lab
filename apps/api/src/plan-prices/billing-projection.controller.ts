import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { ApiExcludeController, ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import { PlatformAdminHmacGuard } from "./platform-admin-hmac.guard";
import { BillingProjectionService } from "./billing-projection.service";

/**
 * FINAL-017 — signed Lab billing-projection partner read (FIN-01 consumer).
 * Same HMAC door family as `/marketplace/v1/plans` (KIORLY_PLANS_ADMIN_*).
 */
@ApiTags("platform-plans")
@ApiExcludeController()
@Public()
@UseGuards(PlatformAdminHmacGuard)
@Controller("marketplace/v1/billing-subscriptions")
export class BillingProjectionController {
  constructor(@Inject(BillingProjectionService) private readonly svc: BillingProjectionService) {}

  @Get() snapshot(@Query("market") market?: string) {
    return this.svc.snapshotForMarket(market?.trim() || "EG");
  }
}
