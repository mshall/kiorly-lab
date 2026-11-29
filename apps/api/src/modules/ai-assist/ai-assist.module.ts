import { Module } from "@nestjs/common";
import { AiAssistController } from "./ai-assist.controller";
import { AiAssistService } from "./ai-assist.service";

/** Deterministic AI-assist helpers, disabled by default, human review always (ADR-090, D-L08). */
@Module({ controllers: [AiAssistController], providers: [AiAssistService] })
export class AiAssistModule {}
