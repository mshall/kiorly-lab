import { Global, Module } from "@nestjs/common";
import { ConsentController } from "./consent.controller";
import { ConsentService } from "./consent.service";

/** E19 purpose-bound consent for cross-tenant sharing (flag LAB_CONSENT_CHECK, OFF by default). */
@Global()
@Module({ controllers: [ConsentController], providers: [ConsentService], exports: [ConsentService] })
export class ConsentModule {}
