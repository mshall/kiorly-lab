import { Module } from "@nestjs/common";
import { ControlTowerController } from "./control-tower.controller";
import { ControlTowerService } from "./control-tower.service";

/** V5 Part 6: one read-only view of specimens, turnaround, critical acknowledgements and analyzer availability. Adds no tables and changes no record. */
@Module({ controllers: [ControlTowerController], providers: [ControlTowerService], exports: [ControlTowerService] })
export class ControlTowerModule {}
