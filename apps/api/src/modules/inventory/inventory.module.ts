import { Module } from "@nestjs/common";
import { InventoryExtController } from "./inventory-ext.controller";
import { InventoryExtService } from "./inventory-ext.service";
import { InventoryController } from "./inventory.controller";
import { PoApprovalService } from "./po-approval.service";
import { InventoryService } from "./inventory.service";

/** M6 KLINV inventory: reagents/consumables, lots + expiry, FEFO consumption per test run, suppliers, POs, GRN, stock counts, cost per test. */
@Module({ controllers: [InventoryController, InventoryExtController], providers: [InventoryService, InventoryExtService, PoApprovalService], exports: [InventoryService, InventoryExtService, PoApprovalService] })
export class InventoryModule {}
