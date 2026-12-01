import { Global, Module } from "@nestjs/common";
import { InboundInboxController } from "./inbound-inbox.controller";
import { InboundInboxService } from "./inbound-inbox.service";

/** E46 inbound inbox (retry, dead-letter, org-scoped replay). Global so any consumer can opt in. */
@Global()
@Module({ controllers: [InboundInboxController], providers: [InboundInboxService], exports: [InboundInboxService] })
export class InboundModule {}
