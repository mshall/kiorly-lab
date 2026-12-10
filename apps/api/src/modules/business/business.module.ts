import { Module } from "@nestjs/common";
import { LabAccountingService } from "./accounting.service";
import { CatalogueModule } from "../catalogue/catalogue.module";
import { RegistryModule } from "../registry/registry.module";
import { PayLinksService } from "./paylinks.service";
import { PriceApprovalController } from "./price-approval.controller";
import { PriceApprovalService } from "./price-approval.service";
import { BillingService } from "./billing.service";
import { BusinessController } from "./business.controller";
import { FinanceService } from "./finance.service";
import { IntelligenceService } from "./intelligence.service";
import { FiController } from "./fi.controller";
import { FiService } from "./fi.service";
import { ExportsService } from "./exports.service";
import { InsightsService } from "./insights.service";
import { ReconciliationController } from "./reconciliation.controller";
import { ReconciliationService } from "./reconciliation.service";

/** KLBIZ bounded context: price lists, B2B, invoices (VAT lines only), payments (mock PSP), cash close, TAT, exports. */
@Module({ imports: [CatalogueModule, RegistryModule], controllers: [BusinessController, ReconciliationController, PriceApprovalController, FiController], providers: [LabAccountingService, FiService, PriceApprovalService, ReconciliationService, BillingService, PayLinksService, InsightsService, ExportsService, FinanceService, IntelligenceService], exports: [ReconciliationService, BillingService, PayLinksService, InsightsService, FinanceService] })
export class BusinessModule {}
