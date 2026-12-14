import { Module } from "@nestjs/common";
import { PlanPricesController } from "./plan-prices.controller";
import { PlanPricesService } from "./plan-prices.service";
import { PlatformAdminHmacGuard } from "./platform-admin-hmac.guard";
import { BillingProjectionController } from "./billing-projection.controller";
import { BillingProjectionService } from "./billing-projection.service";

@Module({
  controllers: [PlanPricesController, BillingProjectionController],
  providers: [PlanPricesService, BillingProjectionService, PlatformAdminHmacGuard],
})
export class PlanPricesModule {}
