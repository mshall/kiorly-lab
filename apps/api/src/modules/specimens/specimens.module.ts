import { Module } from "@nestjs/common";
import { AccessionLookupService } from "./accession-lookup.service";
import { CustodyService } from "./custody.service";
import { SpecimenExceptionService } from "./specimen-exception.service";
import { TraceabilityReconciliationService } from "./traceability-reconciliation.service";
import { SpecimensController } from "./specimens.controller";
import { SpecimensService } from "./specimens.service";

/** KLSPC bounded context. SAFETY PATH: never flag-gated (ADR-025). */
@Module({ controllers: [SpecimensController], providers: [SpecimensService, CustodyService, SpecimenExceptionService, AccessionLookupService, TraceabilityReconciliationService], exports: [SpecimensService, CustodyService, SpecimenExceptionService, AccessionLookupService] })
export class SpecimensModule {}
