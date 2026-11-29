import { Module } from "@nestjs/common";
import { ObservabilityModule } from "../observability/observability.module";
import { QualityExtController } from "./quality-ext.controller";
import { QualityExtService } from "./quality-ext.service";
import { QualityController } from "./quality.controller";
import { QualityService } from "./quality.service";

/** M5 KLQM quality management: QC lots/statistics, calibration, EQA, maintenance, NCR/CAPA, document control; plus internal audits, management review, competency and accreditation evidence (ADR-090). */
@Module({ imports: [ObservabilityModule], controllers: [QualityController, QualityExtController], providers: [QualityService, QualityExtService], exports: [QualityService, QualityExtService] })
export class QualityModule {}
