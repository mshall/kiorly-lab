import { consent } from "@kiorly/engines";

/** E19: the decision is the contract's own ConsentLedger (platform/engines/consent.ts, shared package @kiorly/engines), rebuilt from the persisted entries. */
export const PURPOSE_LAB_REFERRAL = "LAB_REFERRAL";
export const SCOPES = ["demographics", "specimen", "results"] as const;
export type Scope = (typeof SCOPES)[number];

export interface LedgerRow { kind: string; grantId: string; orgId: string; patientId: string; granteeId: string; purpose: string; scopes: string[]; at: Date; expiresAt: Date | null; actorId: string }

export function decide(rows: LedgerRow[], q: { tenantId: string; patientId: string; granteeId: string; purpose: string; scope: string; now: Date }): { allowed: boolean; reason: string; grantId?: string } {
  const ledger = new consent.ConsentLedger();
  for (const r of rows.filter((x) => x.kind === "GRANTED")) ledger.grant({ id: r.grantId, tenantId: r.orgId, patientId: r.patientId, granteeId: r.granteeId, purpose: r.purpose, scopes: r.scopes, grantedAt: r.at.getTime(), expiresAt: r.expiresAt?.getTime() });
  for (const r of rows.filter((x) => x.kind === "REVOKED")) ledger.revoke(r.grantId, r.at.getTime(), r.actorId);
  return ledger.check({ tenantId: q.tenantId, patientId: q.patientId, granteeId: q.granteeId, purpose: q.purpose, scope: q.scope, now: q.now.getTime() });
}
