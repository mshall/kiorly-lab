import { Module } from "@nestjs/common";
import { FhirController } from "./fhir.controller";
import { FhirService } from "./fhir.service";

/** L-P1-13: read-only FHIR R4 export of existing records (mapping only, never claimed as conformant or certified). Off by default. */
@Module({ controllers: [FhirController], providers: [FhirService], exports: [FhirService] })
export class FhirModule {}
