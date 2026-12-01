import { Global, Module } from "@nestjs/common";
import { SafetyRulesController } from "./safety-rules.controller";
import { SafetyRulesService } from "./safety-rules.service";

/** E22: versioned, maker-checker approved critical-value and delta-check rules (flag LAB_SAFETY_RULE_APPROVAL, OFF by default). */
@Global()
@Module({ controllers: [SafetyRulesController], providers: [SafetyRulesService], exports: [SafetyRulesService] })
export class SafetyRulesModule {}
