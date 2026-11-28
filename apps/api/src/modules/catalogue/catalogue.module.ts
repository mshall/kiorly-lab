import { Module } from "@nestjs/common";
import { CatalogueBulkController } from "./catalogue-bulk.controller";
import { CatalogueController } from "./catalogue.controller";
import { CatalogueResetService } from "./catalogue-reset.service";
import { CatalogueBulkService } from "./bulk/catalogue-bulk.service";
import { CatalogueImportService } from "./catalogue-import.service";
import { CatalogueService } from "./catalogue.service";
import { ReferenceController } from "./reference/reference.controller";
import { ReferenceScheduler, ReferenceService } from "./reference/reference.service";
import { ReferenceSyncService } from "./reference/reference-sync";

@Module({ controllers: [CatalogueController, CatalogueBulkController, ReferenceController], providers: [CatalogueService, CatalogueImportService, CatalogueResetService, CatalogueBulkService, ReferenceService, ReferenceSyncService, ReferenceScheduler], exports: [CatalogueService, ReferenceSyncService] })
export class CatalogueModule {}
