import { Module } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { AdaptersModule } from "./adapters/adapters.module";
import { AuditInterceptor } from "./audit/audit.interceptor";
import { AuditModule } from "./audit/audit.module";
import { AuthGuard } from "./auth/auth.guard";
import { AuthModule } from "./auth/auth.module";
import { CoreModule } from "./common/core.module";
import { ZodInterceptor } from "./common/zod";
import { FeatureFlagsModule } from "./feature-flags/feature-flags.module";
import { RequiresFlagGuard } from "./feature-flags/requires-flag.guard";
import { HealthModule } from "./health/health.module";
import { IntegrationModule } from "./integration/integration.module";
import { EntitlementGuard } from "./kernel-adapter/entitlement.guard";
import { KernelModule } from "./kernel-adapter/kernel.module";
import { SubscriptionModule } from "./subscription/subscription.module";
import { PlanPricesModule } from "./plan-prices/plan-prices.module";
import { AdminModule } from "./modules/admin/admin.module";
import { AnalysisQcModule } from "./modules/analysis-qc/analysis-qc.module";
import { AnalyticsModule } from "./modules/analytics/analytics.module";
import { AnalyzersModule } from "./modules/analyzers/analyzers.module";
import { BusinessModule } from "./modules/business/business.module";
import { InsuranceModule } from "./modules/insurance/insurance.module";
import { CredentialsModule } from "./modules/credentials/credentials.module";
import { ProvidersModule } from "./providers/providers.module";
import { CatalogueModule } from "./modules/catalogue/catalogue.module";
import { CriticalModule } from "./modules/critical/critical.module";
import { FieldSafetyModule } from "./modules/field-safety/field-safety.module";
import { HistopathologyModule } from "./modules/histopathology/histopathology.module";
import { InventoryModule } from "./modules/inventory/inventory.module";
import { MicrobiologyModule } from "./modules/microbiology/microbiology.module";
import { OrdersModule } from "./modules/orders/orders.module";
import { PreanalyticsModule } from "./modules/preanalytics/preanalytics.module";
import { QualityModule } from "./modules/quality/quality.module";
import { ReceptionModule } from "./modules/reception/reception.module";
import { RegistryModule } from "./modules/registry/registry.module";
import { ReleaseModule } from "./modules/release/release.module";
import { SpecimensModule } from "./modules/specimens/specimens.module";
import { SetupModule } from "./modules/setup/setup.module";
import { GrowthModule } from "./modules/growth/growth.module";
import { MobileGuard } from "./modules/mobile/mobile.guard";
import { MobileModule } from "./modules/mobile/mobile.module";
import { MobileAlertsModule } from "./modules/mobile-alerts/mobile-alerts.module";
import { LayeredConfigModule } from "./modules/config/config.module";
import { ProviderPortsModule } from "./provider-ports/provider-ports.module";
import { InboxModule } from "./modules/inbox/inbox.module";
import { StorefrontModule } from "./modules/storefront/storefront.module";
import { PassportPortalModule } from "./modules/passport-portal/passport-portal.module";
import { ConsolidatedModule } from "./modules/consolidated/consolidated.module";
import { FhirModule } from "./modules/fhir/fhir.module";
import { CentralProcurementModule } from "./modules/central-procurement/central-procurement.module";
import { WorkflowAutomationModule } from "./modules/workflow-automation/workflow-automation.module";
import { AiAssistModule } from "./modules/ai-assist/ai-assist.module";
import { LabNetworkModule } from "./modules/lab-network/lab-network.module";
import { ElectronicOrdersModule } from "./modules/electronic-orders/electronic-orders.module";
import { ComplianceModule } from "./modules/compliance/compliance.module";
import { SafetyRulesModule } from "./modules/safety-rules/safety-rules.module";
import { ConsentModule } from "./modules/consent/consent.module";
import { InboundModule } from "./inbound/inbound.module";
import { ObservabilityModule } from "./modules/observability/observability.module";
import { ControlTowerModule } from "./modules/control-tower/control-tower.module";
import { OutboxModule } from "./outbox/outbox.module";
import { CommsHubModule } from "./comms-hub/comms-hub.module";
import { PrismaModule } from "./prisma/prisma.module";
import { AccountingPeriodModule } from "./modules/accounting/period.module";

@Module({
  imports: [
    PrismaModule, AuthModule, AuditModule, OutboxModule, CommsHubModule, AdaptersModule, KernelModule, SubscriptionModule, PlanPricesModule, CoreModule, FeatureFlagsModule, HealthModule,
    AdminModule, CatalogueModule, OrdersModule, SpecimensModule, AnalysisQcModule, AnalyzersModule, CriticalModule, FieldSafetyModule, ReleaseModule, BusinessModule, InsuranceModule, CredentialsModule, AccountingPeriodModule, ProvidersModule, RegistryModule, ReceptionModule, PreanalyticsModule, MicrobiologyModule, HistopathologyModule, QualityModule, InventoryModule, AnalyticsModule, MobileAlertsModule, MobileModule, IntegrationModule, SetupModule, GrowthModule, ObservabilityModule, ControlTowerModule, ComplianceModule, ElectronicOrdersModule, LabNetworkModule, AiAssistModule, ConsolidatedModule, FhirModule, CentralProcurementModule, WorkflowAutomationModule, StorefrontModule, PassportPortalModule, InboxModule, InboundModule, ProviderPortsModule, LayeredConfigModule, SafetyRulesModule, ConsentModule,
  ],
  providers: [
    // order matters: authenticate first, then flag, then plan entitlement
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RequiresFlagGuard },
    { provide: APP_GUARD, useClass: EntitlementGuard },
    // Kiorly: device binding (401 DEVICE_REVOKED) + mobile_staff_app entitlement (403 FEATURE_DISABLED)
    { provide: APP_GUARD, useClass: MobileGuard },
    { provide: APP_INTERCEPTOR, useClass: ZodInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
