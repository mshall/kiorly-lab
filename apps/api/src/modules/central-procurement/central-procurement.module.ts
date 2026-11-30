import { Module } from "@nestjs/common";
import { BusinessModule } from "../business/business.module";
import { InventoryModule } from "../inventory/inventory.module";
import { ChainFinanceService } from "./chain-finance.service";
import { ProcurementController } from "./procurement.controller";
import { ProcurementService } from "./procurement.service";

/** L-P1-11 second half: central procurement across branches and the consolidated accounting summary, reusing the inventory and finance modules. Off by default. */
@Module({ imports: [InventoryModule, BusinessModule], controllers: [ProcurementController], providers: [ProcurementService, ChainFinanceService], exports: [ProcurementService] })
export class CentralProcurementModule {}
