import { Module } from "@nestjs/common";
import { ConsolidatedController } from "./consolidated.controller";
import { ConsolidatedService } from "./consolidated.service";

/** Multi-branch consolidated reporting and scheduled export (ADR-090). */
@Module({ controllers: [ConsolidatedController], providers: [ConsolidatedService], exports: [ConsolidatedService] })
export class ConsolidatedModule {}
