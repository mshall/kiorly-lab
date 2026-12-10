import type { configStore } from "@kiorex/engines";

/** Registered layered settings. A key must be listed here before it can be set; `locked` keys are fixed at the global level and no organisation or lab can override them. */
export const CONFIG_KEYS: readonly configStore.KeyDef[] = [
  { key: "reports.footer_note", type: "string", default: "", maxLength: 300, note: "Text printed at the foot of a released report" },
  { key: "orders.stat_tat_minutes", type: "number", default: 60, min: 5, max: 1440, note: "Turnaround target for STAT orders" },
  { key: "inventory.expiry_warning_days", type: "number", default: 60, min: 1, max: 365, note: "Days before expiry that a lot is flagged" },
  { key: "comms_hub.mode", type: "string", default: "shadow", maxLength: 16, note: "ADR-101, only while lab.comms_via_hub is on: shadow (legacy sends, the hub only dry-runs) or primary (the hub sends; legacy skipped). Any other value means shadow" },
  { key: "orders.require_complete_patient", type: "boolean", default: false, note: "Counter orders need the patient's name, sex and date of birth before the order exists (STAT never blocks). Off: the same is still required before a specimen is taken" },
  { key: "results.medical_validation_required", type: "boolean", default: true, locked: true, note: "Regulatory: locked globally, no organisation or lab can switch medical validation off (ADR-025)" },
];
