import type { StaffRole } from "../generated/prisma/client";

/** Permission catalogue (KX-07 roles). Tenant isolation is separate and not a permission (safety.lab.tenant_isolation). */
export const PERMISSIONS = [
  "catalogue.read", "catalogue.write",
  /** Reset the lab's own test catalogue and replace it by an import (owner and lab director only, like every permission outside the lists below). */
  "catalogue.reset",
  "patients.read", "patients.write",
  "orders.read", "orders.create", "orders.cancel",
  "collection.manage", "collection.perform",
  "specimens.read", "specimens.label", "specimens.collect", "specimens.receive", "specimens.process", "specimens.reject", "specimens.exception",
  "results.read", "results.enter", "results.second_entry", "results.tech_validate", "results.medical_validate", "results.correct",
  "qc.read", "qc.run", "qc.clear_block", "instruments.manage", "analyzers.ingest",
  "reports.read", "reports.sign", "reports.release",
  "critical.read", "critical.ack", "critical.configure",
  "billing.read", "billing.invoice", "billing.payment", "billing.cashclose", "billing.pricing",
  "dashboard.read", "exports.run",
  "staff.manage", "settings.manage", "audit.read",
  // standalone-LIS additions (registry, reception, pre-analytics, analytics, quality, inventory, finance, analytics)
  "patients.merge", "referrers.read", "referrers.write", "orders.edit", "queue.manage", "appointments.manage",
  "storage.manage", "manifests.manage", "results.rerun", "micro.enter", "histo.report",
  "quality.read", "quality.log", "quality.manage", "documents.approve",
  "inventory.read", "inventory.manage", "finance.commissions", "expenses.manage", "analytics.read", "reports.deliver", "templates.manage",
  // L-P1-11 central procurement approval, L-P1-13 FHIR export
  "procurement.approve", "fhir.read",
  // E32 bank reconciliation: prepare (finance) and approve the close (a different person)
  "finance.reconcile", "finance.reconcile.approve",
  // E46 inbound inbox: see dead letters, replay them (owner and director only)
  "ops.inbox.read", "ops.inbox.replay",
  // E48 audit tamper evidence: verify the chain, seal a checkpoint
  "audit.verify",
  // E22 critical-value and delta-check rule approval (maker-checker): propose a version, approve it as a different clinical user
  "safety.rules.read", "safety.rules.propose", "safety.rules.approve",
  // E19 purpose-bound consent for lab-to-lab sharing
  "consent.read", "consent.manage",
  // E27 purchase-order approval tiers: set the policy, approve a PO (never its creator)
  "po.approve",
  // E24 price-list approval: set the policy, approve a parked price change (never the requester)
  "price.approve",
  // Provider settings per organisation (mode, adapter, secret references; a move to live needs a second person): owner and lab director only, never granted to another role
  "providers.manage",
  // Shared Financial Intelligence and Business Action Center (@kiorly/engines): owner, director, manager and finance only
  "fi.view", "fi.action.investigate", "fi.action.approve", "fi.action.assign", "fi.action.execute", "fi.action.verify",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const all = [...PERMISSIONS] as Permission[];
const clinicalRead: Permission[] = ["catalogue.read", "patients.read", "orders.read", "specimens.read", "results.read", "qc.read", "reports.read", "critical.read", "dashboard.read"];

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  OWNER: all,
  LAB_DIRECTOR: all,
  AUTHORIZED_SIGNATORY: [
    ...clinicalRead, "results.medical_validate", "results.correct", "reports.sign", "reports.release", "critical.ack", "qc.clear_block", "audit.read",
    "histo.report", "micro.enter", "quality.read", "documents.approve", "analytics.read", "referrers.read", "reports.deliver", "results.rerun",
    "safety.rules.read", "safety.rules.approve",
  ],
  TECHNOLOGIST: [
    ...clinicalRead, "specimens.label", "specimens.receive", "specimens.process", "specimens.reject", "results.enter", "results.second_entry",
    "results.tech_validate", "results.correct", "qc.run", "instruments.manage", "analyzers.ingest", "critical.ack",
    "results.rerun", "micro.enter", "quality.read", "quality.log", "inventory.read", "storage.manage", "manifests.manage",
  ],
  PHLEBOTOMIST: ["orders.read", "patients.read", "catalogue.read", "specimens.read", "specimens.label", "specimens.collect", "collection.perform"],
  RECEPTION: [
    "catalogue.read", "patients.read", "patients.write", "orders.read", "orders.create", "orders.cancel", "collection.manage", "specimens.read",
    "specimens.label", "specimens.collect", "reports.read", "reports.release", "billing.read", "billing.invoice", "billing.payment", "billing.cashclose", "dashboard.read",
    "referrers.read", "orders.edit", "queue.manage", "appointments.manage", "reports.deliver", "consent.read", "consent.manage",
  ],
  BRANCH_MANAGER: [
    ...clinicalRead, "orders.create", "orders.cancel", "collection.manage", "billing.read", "billing.invoice", "billing.payment", "billing.cashclose",
    "billing.pricing", "exports.run", "staff.manage", "audit.read", "catalogue.write", "instruments.manage", "finance.reconcile.approve", "price.approve",
    "patients.write", "patients.merge", "referrers.read", "referrers.write", "orders.edit", "queue.manage", "appointments.manage", "storage.manage", "manifests.manage",
    "quality.read", "quality.log", "inventory.read", "inventory.manage", "finance.commissions", "expenses.manage", "analytics.read", "reports.deliver", "templates.manage", "consent.read", "consent.manage", "fi.view", "fi.action.investigate", "fi.action.assign", "fi.action.execute",
  ],
  /** Shift/bench supervisor: runs the floor, approves quality records, merges duplicates; cannot sign reports or touch finance. */
  SUPERVISOR: [
    ...clinicalRead, "patients.write", "patients.merge", "orders.create", "orders.cancel", "orders.edit", "collection.manage", "queue.manage", "appointments.manage",
    "specimens.label", "specimens.collect", "specimens.receive", "specimens.process", "specimens.reject", "specimens.exception", "storage.manage", "manifests.manage",
    "results.enter", "results.second_entry", "results.tech_validate", "results.correct", "results.rerun", "micro.enter", "qc.run", "qc.clear_block", "instruments.manage", "analyzers.ingest",
    "critical.ack", "critical.configure", "safety.rules.read", "safety.rules.propose", "consent.read", "consent.manage", "quality.read", "quality.log", "quality.manage", "inventory.read", "inventory.manage", "referrers.read", "analytics.read", "audit.read", "exports.run", "reports.deliver",
  ],
  /** Finance officer: billing, receivables, commissions, expenses, analytics; no clinical entry. */
  FINANCE: [
    "catalogue.read", "patients.read", "orders.read", "reports.read", "dashboard.read", "billing.read", "billing.invoice", "billing.payment", "billing.cashclose", "billing.pricing",
    "referrers.read", "referrers.write", "finance.commissions", "expenses.manage", "exports.run", "analytics.read", "inventory.read", "procurement.approve", "finance.reconcile", "po.approve", "price.approve", "fi.view", "fi.action.investigate", "fi.action.execute", "fi.action.verify",
  ],
};

export const PRIVILEGED_ROLES: readonly StaffRole[] = ["OWNER", "LAB_DIRECTOR", "AUTHORIZED_SIGNATORY"];
/** Who may perform medical validation / sign reports. */
export const SIGNATORY_ROLES: readonly StaffRole[] = ["AUTHORIZED_SIGNATORY", "LAB_DIRECTOR"];

/** L-P0-2: a signatory whose recorded licence has run out may not validate, sign or revoke until the licence is renewed in staff settings. No date recorded = not blocked. */
export const signatoryLicenceExpired = (u: { signatoryLicenceExpiresAt?: Date | null }, at = new Date()): boolean => Boolean(u.signatoryLicenceExpiresAt && u.signatoryLicenceExpiresAt.getTime() < at.getTime());

export const hasPermission = (role: StaffRole, p: Permission): boolean => ROLE_PERMISSIONS[role].includes(p);

/** safety.lab.privileged_mfa: privileged roles need an MFA claim when enforcement is on (always in production). */
export function mfaSatisfied(role: StaffRole, amr: readonly string[] | undefined, enforced: boolean): boolean {
  if (!enforced || !PRIVILEGED_ROLES.includes(role)) return true;
  return (amr ?? []).some((m) => ["mfa", "otp", "hwk", "swk"].includes(m));
}
