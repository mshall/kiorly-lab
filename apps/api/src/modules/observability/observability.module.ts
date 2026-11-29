import { Module } from "@nestjs/common";
import { ObservabilityController } from "./observability.controller";
import { SliService } from "./sli.service";

/** ADR-085 (L-P0-9): service level indicators of spec section 43 and their documented definitions. */
@Module({ controllers: [ObservabilityController], providers: [SliService], exports: [SliService] })
export class ObservabilityModule {}
