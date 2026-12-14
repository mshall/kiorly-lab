import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { ApiExcludeController, ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import { PlatformAdminHmacGuard } from "./platform-admin-hmac.guard";
import { AdoptionSignalsService } from "./adoption-signals.service";

/** CLOSE-020 — signed Lab adoption aggregates. */
@ApiTags("platform-plans")
@ApiExcludeController()
@Public()
@UseGuards(PlatformAdminHmacGuard)
@Controller("marketplace/v1/adoption-signals")
export class AdoptionSignalsController {
  constructor(@Inject(AdoptionSignalsService) private readonly svc: AdoptionSignalsService) {}

  @Get() snapshot(@Query("market") market?: string, @Query("windowDays") windowDays?: string) {
    return this.svc.snapshotForMarket(market?.trim() || "EG", Number(windowDays) || 90);
  }
}