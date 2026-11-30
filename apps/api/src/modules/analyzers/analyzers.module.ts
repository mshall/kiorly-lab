import { Module } from "@nestjs/common";
import { AnalysisQcModule } from "../analysis-qc/analysis-qc.module";
import { AnalyzerIngestService } from "./analyzer-ingest.service";
import { AnalyzerSimulatorService, MockAnalyzerTransport } from "./analyzer-simulator.service";
import { AnalyzersController } from "./analyzers.controller";
import { DeviceRegistryService } from "./device-registry.service";
import { GatewayService } from "./gateway.service";
import { GatewayWorklistService } from "./gateway-worklist.service";

/** KLQC01 analyzer connectivity (flag lab.analyzer_interfaces). */
@Module({ imports: [AnalysisQcModule], controllers: [AnalyzersController], providers: [GatewayService, GatewayWorklistService, DeviceRegistryService, AnalyzerIngestService, AnalyzerSimulatorService, MockAnalyzerTransport], exports: [GatewayService, DeviceRegistryService, AnalyzerIngestService, AnalyzerSimulatorService] })
export class AnalyzersModule {}
