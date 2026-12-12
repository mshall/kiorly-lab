import { Module } from "@nestjs/common";
import { BusinessModule } from "../modules/business/business.module";
import { ProviderPortsController } from "./provider-ports.controller";
import { ProviderPortsService } from "./provider-ports.service";
import { ProviderSettingsController } from "./provider-settings.controller";
import { ProviderSettingsService } from "./provider-settings.service";
import { UploadScanService } from "./upload-scan.service";

/** The port runtime and the upload scan, with no dependency on any feature module (so uploads, push and imports can all use it without cycles). */
@Module({ providers: [ProviderPortsService, UploadScanService], exports: [ProviderPortsService, UploadScanService] })
export class ProviderPortsCoreModule {}

/** Host wiring for the shared @kiorly/engines provider ports (E32 bank feed, E45 analyser, E47 malware scan, E38 push). Every switch OFF by default; fixture adapters only. */
@Module({ imports: [ProviderPortsCoreModule, BusinessModule], controllers: [ProviderPortsController, ProviderSettingsController], providers: [ProviderSettingsService] })
export class ProviderPortsModule {}
