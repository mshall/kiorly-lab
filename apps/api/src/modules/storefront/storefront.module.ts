import { Module } from "@nestjs/common";
import { OrdersModule } from "../orders/orders.module";
import { StorefrontController } from "./storefront.controller";
import { StorefrontService } from "./storefront.service";

/** White-label storefront data model and public booking API (ADR-090). No new domain, no DNS. */
@Module({ imports: [OrdersModule], controllers: [StorefrontController], providers: [StorefrontService], exports: [StorefrontService] })
export class StorefrontModule {}
