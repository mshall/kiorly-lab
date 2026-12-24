/** Shape of GET /control/v1/flags/snapshot (INTEGRATION.md): the engine's types. The signed poll, verification and storage are the shared `@kiorly/flag-snapshot` consumer (see feature-flags.service.ts). */
import type { flagGate } from "@kiorly/engines";
export type FlagSnapshot = flagGate.FlagSnapshot;
export type SnapshotFlag = flagGate.SnapshotFlag;
