import { Module } from "@nestjs/common";
import { BusinessModule } from "../modules/business/business.module";
import { DevProvidersController } from "./dev-providers.controller";
import { ProviderEventsService } from "./provider-events.service";
import { ProviderWebhooksController } from "./provider-webhooks.controller";
import { SubscriptionModule } from "../subscription/subscription.module";
import { KiorlyPayEventsController } from "./kiorly-pay-events.controller";
import { KiorlyPayEventsService } from "./kiorly-pay-events.service";

/** Provider callbacks (signed webhooks), Kiorly Pay product callbacks (WS5) + dev-only simulator. Messaging/PSP ports live in src/adapters (AdaptersModule). */
@Module({ imports: [BusinessModule, SubscriptionModule], controllers: [ProviderWebhooksController, KiorlyPayEventsController, DevProvidersController], providers: [ProviderEventsService, KiorlyPayEventsService], exports: [ProviderEventsService] })
export class ProvidersModule {}
