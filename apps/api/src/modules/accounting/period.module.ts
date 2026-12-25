import { Module } from "@nestjs/common";
import { AccountingPeriodController } from "./period.controller";
import { AccountingPeriodService } from "./period.service";

@Module({ controllers: [AccountingPeriodController], providers: [AccountingPeriodService] })
export class AccountingPeriodModule {}
