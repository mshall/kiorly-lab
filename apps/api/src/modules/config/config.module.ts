import { Module } from "@nestjs/common";
import { ConfigController } from "./config.controller";
import { ConfigService } from "./config.service";

/** E07 layered configuration on the shared configStore runner. */
@Module({ controllers: [ConfigController], providers: [ConfigService], exports: [ConfigService] })
export class LayeredConfigModule {}
