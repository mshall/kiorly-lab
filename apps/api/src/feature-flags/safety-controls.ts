import { flagGate } from "@kiorly/engines";
import { SAFETY_CONTROLS } from "@kiorly/lab-shared";

/**
 * ADR-025: safety controls are NEVER feature flags. A switch that can disable them is itself a hazard.
 * Safety-path directories (relative to src/modules) must never reference FeatureFlagsService / RequiresFlag;
 * safety-controls.node.test.ts enforces this in CI.
 */
export const SAFETY_CONTROL_IDS: readonly string[] = SAFETY_CONTROLS.map((c) => c.id);
export const SAFETY_PATH_DIRS: readonly string[] = ["specimens", "analysis-qc", "release", "critical", "field-safety", "preanalytics", "mobile-alerts"];

export const SafetyControlNotAFlagError = flagGate.SafetyControlNotAFlagError;
export const isSafetyControlKey = (key: string): boolean => flagGate.isSafetyControlKey(key, SAFETY_CONTROL_IDS);
