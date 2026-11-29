import { Module } from "@nestjs/common";
import { OrdersModule } from "../orders/orders.module";
import { ReceptionModule } from "../reception/reception.module";
import { ElectronicOrdersController } from "./electronic-orders.controller";
import { ElectronicOrdersService } from "./electronic-orders.service";

/** L-P1-1 lab-side intake of electronic lab orders (ADR-088). */
@Module({ imports: [OrdersModule, ReceptionModule], controllers: [ElectronicOrdersController], providers: [ElectronicOrdersService], exports: [ElectronicOrdersService] })
export class ElectronicOrdersModule {}
