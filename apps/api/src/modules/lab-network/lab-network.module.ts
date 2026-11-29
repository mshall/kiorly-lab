import { Module } from "@nestjs/common";
import { ComplianceModule } from "../compliance/compliance.module";
import { OrdersModule } from "../orders/orders.module";
import { SpecimensModule } from "../specimens/specimens.module";
import { NetworkController } from "./network.controller";
import { NetworkService } from "./network.service";

/** L-P1-5 Lab Network (ADR-089): partner laboratories, B2B quotation, referral orders with chain of custody, result return, B2B invoices, settlement, disputes. */
@Module({ imports: [ComplianceModule, OrdersModule, SpecimensModule], controllers: [NetworkController], providers: [NetworkService], exports: [NetworkService] })
export class LabNetworkModule {}
