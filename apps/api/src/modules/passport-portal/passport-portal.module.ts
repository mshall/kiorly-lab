import { Module } from "@nestjs/common";
import { PassportPortalController, PublicPassportPortalController } from "./passport-portal.controller";
import { PassportPortalService } from "./passport-portal.service";

/** PASSPORT_SCALE_01 ps-09: branded public page for the Laboratory (flag lab.passport_portal, launch-locked OFF). */
@Module({ controllers: [PassportPortalController, PublicPassportPortalController], providers: [PassportPortalService], exports: [PassportPortalService] })
export class PassportPortalModule {}
