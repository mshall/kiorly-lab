import { Module } from "@nestjs/common";
import { InsuranceController } from "./insurance.controller";
import { InsuranceService } from "./insurance.service";

/** E34 Insurance and Claims (@kiorex/engines insuranceCore), flag lab.insurance_claims (launch-locked, OFF). */
@Module({ controllers: [InsuranceController], providers: [InsuranceService], exports: [InsuranceService] })
export class InsuranceModule {}
