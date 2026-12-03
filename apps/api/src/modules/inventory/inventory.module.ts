import { Module } from "@nestjs/common";
import { InventoryExtController } from "./inventory-ext.controller";
import { InventoryExtService } from "./inventory-ext.service";
import { InventoryController } from "./inventory.controller";
import { PoApprovalService } from "./po-approval.service";
import { InventoryService } from "./inventory.service";
import { SupplierLinkPublicController, SupplierLinkController } from "./supplier-link.controller";
import { SupplierLinkService } from "./supplier-link.service";

/** M6 KLINV inventory: reagents/consumables, lots + expiry, FEFO consumption per test run, suppliers, POs, GRN, stock counts, cost per test. */
@Module({ controllers: [InventoryController, InventoryExtController, SupplierLinkController, SupplierLinkPublicController], providers: [InventoryService, InventoryExtService, PoApprovalService, SupplierLinkService], exports: [InventoryService, InventoryExtService, PoApprovalService] })
export class InventoryModule {}
