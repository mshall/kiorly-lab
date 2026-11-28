import { Module } from "@nestjs/common";
import { CatalogueController } from "./catalogue.controller";
import { CatalogueImportService } from "./catalogue-import.service";
import { CatalogueService } from "./catalogue.service";
import { ReferenceController } from "./reference/reference.controller";
import { ReferenceScheduler, ReferenceService } from "./reference/reference.service";
import { ReferenceSyncService } from "./reference/reference-sync";

@Module({ controllers: [CatalogueController, ReferenceController], providers: [CatalogueService, CatalogueImportService, ReferenceService, ReferenceSyncService, ReferenceScheduler], exports: [CatalogueService, ReferenceSyncService] })
export class CatalogueModule {}
