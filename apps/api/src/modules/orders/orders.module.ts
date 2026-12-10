import { Module } from "@nestjs/common";
import { FieldSafetyModule } from "../field-safety/field-safety.module";
import { RegistryModule } from "../registry/registry.module";
import { SpecimensModule } from "../specimens/specimens.module";
import { HomeCollectionService } from "./home-collection.service";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { LayeredConfigModule } from "../config/config.module";
import { PatientIdentityService } from "./patient-identity";
import { PatientsService } from "./patients.service";
import { PASSPORT_CLIENT, PassportScanService, passportClientFactory } from "./passport-scan.service";

/** KLORD bounded context: orders, patients, consent, home collection. */
@Module({
  imports: [SpecimensModule, FieldSafetyModule, RegistryModule, LayeredConfigModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    PatientsService,
    PatientIdentityService,
    HomeCollectionService,
    PassportScanService,
    { provide: PASSPORT_CLIENT, useFactory: passportClientFactory },
  ],
  exports: [OrdersService, PatientsService, PatientIdentityService],
})
export class OrdersModule {}
