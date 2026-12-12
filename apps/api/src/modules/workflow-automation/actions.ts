import type { automationPolicy } from "@kiorly/engines";
type DomainAction = automationPolicy.DomainAction;

/** First executable lab action: a central-procurement REQUEST for one reagent or consumable. It orders nothing and sends nothing: R2, approval required, retry-safe by key, reconcilable, undo = cancel the request. No patient data. */
export const REQUEST_ACTION: DomainAction = {
  id: "lab.reagent.request_draft", domain: "LABORATORY", product: "lab", title: "Create a reagent reorder REQUEST (draft, not an order) for one item",
  input: { labId: { type: "id", required: true }, itemId: { type: "id", required: true }, qty: { type: "number", required: true, max: 100000 } },
  output: { requestId: { type: "id", required: true } },
  requiredPermission: "inventory.manage", risk: "R2", maxAuthority: "A3", requiresApproval: true, tenantScope: "ORG", idempotency: "KEY", sideEffect: "INTERNAL_WRITE", externalDependency: null,
  compensation: { actionId: "lab.reagent.request_cancel" },
};
export const REQUEST_CANCEL_ACTION: DomainAction = {
  id: "lab.reagent.request_cancel", domain: "LABORATORY", product: "lab", title: "Cancel a reagent reorder request (compensation)",
  input: { requestId: { type: "id", required: true } }, output: { ok: { type: "boolean", required: true } },
  requiredPermission: "inventory.manage", risk: "R1", maxAuthority: "A3", requiresApproval: false, tenantScope: "ORG", idempotency: "NATURAL", sideEffect: "INTERNAL_WRITE", externalDependency: null, compensation: { reconcile: true },
};
export const ACTIONS: DomainAction[] = [REQUEST_ACTION, REQUEST_CANCEL_ACTION];

export const REORDER_WORKFLOW = {
  id: "lab.reagent_reorder_request", version: 1, domain: "LABORATORY", product: "lab", title: "Reagent reorder request after approval", trigger: { eventType: "reagent.low" }, riskTier: "R2" as const, level: "A3" as const,
  start: "ap", maxSteps: 10, maxDurationMs: 3 * 86_400_000, maxCausationDepth: 2, cooldownMs: 0, lifecycle: "ACTIVE" as const,
  steps: {
    ap: { id: "ap", kind: "wait_approval" as const, actionStepId: "req", ttlMs: 24 * 3_600_000, next: "req" },
    req: { id: "req", kind: "action" as const, actionId: "lab.reagent.request_draft", params: { labId: "$data.labId", itemId: "$data.itemId", qty: "$data.qty" }, next: "end" },
    end: { id: "end", kind: "end" as const },
  },
};
