import { Module } from "@nestjs/common";
import { CentralProcurementModule } from "../central-procurement/central-procurement.module";
import { WorkflowAutomationController } from "./workflow-automation.controller";
import { WorkflowAutomationService } from "./workflow-automation.service";

@Module({ imports: [CentralProcurementModule], controllers: [WorkflowAutomationController], providers: [WorkflowAutomationService], exports: [WorkflowAutomationService] })
export class WorkflowAutomationModule {}
