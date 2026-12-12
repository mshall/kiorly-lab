// V5.1: Lab wiring of the shared engines. Pure mappers from Lab records to engine inputs; the engines own the rules.
// Reorder output is a DRAFT for a person: nothing here creates a purchase order. A missing record is a finding, never compliance.
import { procurementAuto, qualityMonitor } from "@kiorly/engines";

export type ItemFacts = {
  itemId: string; code: string; name: string; unit: string;
  reorderLevel: number; reorderQty: number; leadTimeDays: number;
  /** Lots counting as cover: ACTIVE and not expired. Quarantined, expired and depleted lots are excluded by the caller. */
  usableQty: number; shortDatedQty: number;
  /** Quantity on open purchase orders not yet received. */
  onOrderQty: number;
  /** Consumed over the look-back window, and the window length in days. */
  consumedQty: number; windowDays: number;
  hasApprovedSupplier: boolean;
};

export type ReorderDraft = { itemId: string; code: string; name: string; unit: string; status: "REORDER" | "BLOCKED"; qty: number; reason: string; basis: string; draftOnly: true };

/** Reorder level is the lab's own safety and minimum; the maximum is level plus the configured reorder quantity. An item with no configured level is never suggested: that is a setup gap, not a stock decision. */
export function reorderDrafts(items: readonly ItemFacts[]): { drafts: ReorderDraft[]; notConfigured: string[]; okCount: number } {
  const drafts: ReorderDraft[] = []; const notConfigured: string[] = []; let okCount = 0;
  for (const i of items) {
    if (i.reorderLevel <= 0 || i.reorderQty <= 0) { notConfigured.push(i.code); continue; }
    const r = procurementAuto.reorder({ sku: i.code, onHand: i.usableQty, onOrder: i.onOrderQty, avgDailyDemand: i.windowDays > 0 ? i.consumedQty / i.windowDays : 0, leadDays: i.leadTimeDays, safetyStock: i.reorderLevel, minLevel: i.reorderLevel, maxLevel: i.reorderLevel + i.reorderQty, shortDatedQty: i.shortDatedQty });
    if (r.status === "OK") { okCount += 1; continue; }
    const blocked = r.status === "BLOCKED" || !i.hasApprovedSupplier;
    drafts.push({ itemId: i.itemId, code: i.code, name: i.name, unit: i.unit, status: blocked ? "BLOCKED" : "REORDER", qty: r.qty,
      reason: !i.hasApprovedSupplier && r.status !== "BLOCKED" ? `${r.reason} No supplier is set on the item, so a person must choose one.` : r.reason,
      basis: `Demand is the average of ${i.windowDays} days of recorded consumption (an estimate); lead time ${i.leadTimeDays} days from the supplier record.`, draftOnly: true });
  }
  return { drafts, notConfigured, okCount };
}

export type QualityFacts = {
  today: string;
  instruments: ReadonlyArray<{ id: string; name: string }>;
  /** Latest calibration per instrument and latest QC run per instrument. `pass` is the recorded outcome; nothing is inferred. */
  calibrations: ReadonlyArray<{ instrumentId: string; ref: string; on: string; pass: boolean }>;
  qcRuns: ReadonlyArray<{ instrumentId: string; ref: string; on: string; pass: boolean }>;
};
/** Starting proposals, not validated limits: a lab director sets the real ones. Calibration evidence goes stale after 90 days, a QC run after 1 day. */
export const CALIBRATION_MAX_AGE_DAYS = 90;
export const QC_MAX_AGE_DAYS = 1;

export function qualityFindings(f: QualityFacts) {
  const rules: qualityMonitor.QualityRule[] = []; const evidence: qualityMonitor.Evidence[] = []; const name = new Map<string, string>();
  for (const i of f.instruments) {
    name.set(`cal:${i.id}`, i.name); name.set(`qc:${i.id}`, i.name);
    rules.push({ id: `cal:${i.id}`, version: 1, product: "kiorly-lab", title: `Calibration current: ${i.name}`, severity: "HIGH", requiresEvidence: "calibration record", maxAgeDays: CALIBRATION_MAX_AGE_DAYS, ownerRole: "QUALITY_MANAGER" });
    rules.push({ id: `qc:${i.id}`, version: 1, product: "kiorly-lab", title: `QC run today: ${i.name}`, severity: "CRITICAL", requiresEvidence: "QC run", maxAgeDays: QC_MAX_AGE_DAYS, ownerRole: "TECHNOLOGIST" });
  }
  for (const c of f.calibrations) evidence.push({ ruleId: `cal:${c.instrumentId}`, ref: c.ref, on: c.on, passed: c.pass });
  for (const q of f.qcRuns) evidence.push({ ruleId: `qc:${q.instrumentId}`, ref: q.ref, on: q.on, passed: q.pass });
  const findings = qualityMonitor.runChecks(rules, evidence, f.today);
  const open = qualityMonitor.capaCandidates(findings);
  return { findings: findings.map((x) => ({ ...x, title: rules.find((r) => r.id === x.ruleId)!.title })), capaCandidates: open.length, summary: qualityMonitor.summary(findings), proofOfCompliance: false as const,
    note: "A pass here means recent recorded evidence exists. It is not proof of compliance, and missing evidence is a finding, not a pass." };
}
