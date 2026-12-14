import { Module } from "@nestjs/common";
import { PlanPricesController } from "./plan-prices.controller";
import { PlanPricesService } from "./plan-prices.service";
import { PlatformAdminHmacGuard } from "./platform-admin-hmac.guard";
import { BillingProjectionController } from "./billing-projection.controller";
import { BillingProjectionService } from "./billing-projection.service";
import { AdoptionSignalsController } from "./adoption-signals.controller";
import { AdoptionSignalsService } from "./adoption-signals.service";

@Module({
  controllers: [PlanPricesController, BillingProjectionController, AdoptionSignalsController],
  providers: [PlanPricesService, BillingProjectionService, AdoptionSignalsService, PlatformAdminHmacGuard],
})
export class PlanPricesModule {}
