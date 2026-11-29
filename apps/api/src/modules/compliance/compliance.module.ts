import { Module } from "@nestjs/common";
import { ComplianceController } from "./compliance.controller";
import { FacilityService } from "./facility.service";
import { ParticipationService } from "./participation.service";
import { PolicyService } from "./policy.service";

/** L-P0-2 facility verification, L-P0-3 policy layer, D-L05 participation switches (ADR-087). */
@Module({ controllers: [ComplianceController], providers: [FacilityService, ParticipationService, PolicyService], exports: [FacilityService, ParticipationService, PolicyService] })
export class ComplianceModule {}
