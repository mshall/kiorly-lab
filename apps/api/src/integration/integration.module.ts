import { CriticalModule } from "../modules/critical/critical.module";
import { Module } from "@nestjs/common";
import { OrdersModule } from "../modules/orders/orders.module";
import { ReleaseModule } from "../modules/release/release.module";
import { ComplianceModule } from "../modules/compliance/compliance.module";
import { ElectronicOrdersModule } from "../modules/electronic-orders/electronic-orders.module";
import { CriticalAcknowledgementIntakeController, ElectronicOrdersIntakeController, ResultDeliveryIntakeController } from "./electronic-orders-intake.controller";
import { CompliancePlatformController } from "./compliance-platform.controller";
import { FlagWebhookController } from "./flag-webhook.controller";
import { ResultDeliveryService } from "./result-delivery.service";
import { IntegrationAuthService } from "./integration-auth.service";
import { IntegrationCatalogueService } from "./integration-catalogue.service";
import { IntegrationController } from "./integration.controller";
import { KiorlyConnectController } from "./kiorly-connect.controller";
import { MarketplaceConnectService } from "./kiorly-connect.service";
import { KiorlyFrontDoorController } from "./kiorly-front-door.controller";
import { MarketplaceFrontDoorService } from "./kiorly-front-door.service";

@Module({ imports: [CriticalModule, OrdersModule, ReleaseModule, ComplianceModule, ElectronicOrdersModule], controllers: [ElectronicOrdersIntakeController, CriticalAcknowledgementIntakeController, ResultDeliveryIntakeController, CompliancePlatformController, IntegrationController, FlagWebhookController, KiorlyConnectController, KiorlyFrontDoorController], providers: [ResultDeliveryService, IntegrationAuthService, IntegrationCatalogueService, MarketplaceConnectService, MarketplaceFrontDoorService], exports: [IntegrationAuthService] })
export class IntegrationModule {}
