import { Global, Module } from "@nestjs/common";
import { CriticalModule } from "../modules/critical/critical.module";
import { CommsCallbackController } from "./comms-callback.controller";
import { CommsHubService } from "./comms-hub.service";

/** ADR-101 part D (Lab migration onto the Kiorly communication hub). Global so the messaging and push adapters can use it optionally. */
@Global()
@Module({ imports: [CriticalModule], controllers: [CommsCallbackController], providers: [CommsHubService], exports: [CommsHubService] })
export class CommsHubModule {}
