import { Module } from "@nestjs/common";
import { CustodyService } from "./custody.service";
import { SpecimenExceptionService } from "./specimen-exception.service";
import { TraceabilityReconciliationService } from "./traceability-reconciliation.service";
import { SpecimensController } from "./specimens.controller";
import { SpecimensService } from "./specimens.service";

/** KLSPC bounded context. SAFETY PATH: never flag-gated (ADR-025). */
@Module({ controllers: [SpecimensController], providers: [SpecimensService, CustodyService, SpecimenExceptionService, TraceabilityReconciliationService], exports: [SpecimensService, CustodyService, SpecimenExceptionService] })
export class SpecimensModule {}
