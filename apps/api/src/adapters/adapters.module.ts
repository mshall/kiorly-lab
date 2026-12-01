import { Global, Module } from "@nestjs/common";
import { ProviderPortsCoreModule } from "../provider-ports/provider-ports.module";
import { MobilePushService } from "./mobile-push.adapter";
import { MessagingAdapter } from "./messaging.adapter";
import { PspAdapter } from "./psp.adapter";
import { StorageAdapter } from "./storage.adapter";

@Global()
@Module({ imports: [ProviderPortsCoreModule], providers: [MobilePushService, MessagingAdapter, StorageAdapter, PspAdapter], exports: [ProviderPortsCoreModule, MobilePushService, MessagingAdapter, StorageAdapter, PspAdapter] })
export class AdaptersModule {}
