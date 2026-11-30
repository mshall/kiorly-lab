import { Module } from "@nestjs/common";
import { FieldSafetyModule } from "../field-safety/field-safety.module";
import { SpecimensModule } from "../specimens/specimens.module";
import { HomeCollectionService } from "./home-collection.service";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { PatientIdentityService } from "./patient-identity";
import { PatientsService } from "./patients.service";

/** KLORD bounded context: orders, patients, consent, home collection. */
@Module({ imports: [SpecimensModule, FieldSafetyModule], controllers: [OrdersController], providers: [OrdersService, PatientsService, PatientIdentityService, HomeCollectionService], exports: [OrdersService, PatientsService, PatientIdentityService] })
export class OrdersModule {}
