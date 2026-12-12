import { credentialExpiry } from "@kiorly/engines";

/**
 * OB-27: which Lab act is backed by which staff credential (@kiorly/engines credentialExpiry). Each capability is decided on its own credentials, so a lapsed
 * lab-scientist registration stops technical validation and nothing else, and a lapsed licence stops the signatory acts and nothing else. Report REVOKE is
 * a safety action and is never gated. NEEDS_COUNSEL_REVIEW: the mapping below is the product default until counsel confirms it per market.
 */
export const LAB_CREDENTIAL_KINDS = ["PROFESSIONAL_LICENCE", "SYNDICATE_REGISTRATION", "SPECIALTY_CERTIFICATE", "OTHER"] as const;
export type LabCredentialKind = (typeof LAB_CREDENTIAL_KINDS)[number];

export type LabCapability = "report.sign" | "report.release" | "result.medical_validate" | "result.technical_validate";
export const LAB_CAPABILITY_RULES: readonly credentialExpiry.CapabilityRule[] = [
  { capability: "report.sign", requires: [{ anyOf: ["PROFESSIONAL_LICENCE"] }] },
  /** Checked against the signatory of the report being released (whoever presses release), so a report signed under a licence that has since lapsed or been revoked is not released. */
  { capability: "report.release", requires: [{ anyOf: ["PROFESSIONAL_LICENCE"] }] },
  { capability: "result.medical_validate", requires: [{ anyOf: ["PROFESSIONAL_LICENCE"] }] },
  { capability: "result.technical_validate", requires: [{ anyOf: ["SYNDICATE_REGISTRATION", "PROFESSIONAL_LICENCE"] }] },
];

/** Reminder offsets, days before expiry (engines ONBOARDING_REMINDER_DAYS: 90, 60, 30, 14, 7, 0). */
export const LAB_REMINDER_DAYS: readonly number[] = credentialExpiry.ONBOARDING_REMINDER_DAYS;

export interface CredentialRow { id: string; orgId: string; staffId: string; kind: string; issuer: string; number: string; status: string; issuedOn: string | null; expiresOn: string | null; verifiedBy: string | null; verifiedAt: Date | null; scope: string | null }

/** A stored row as the engine's Credential. REJECTED (a checker refused it) is never valid, so it is handed to the engine as REVOKED. */
export function toEngine(r: CredentialRow): credentialExpiry.Credential {
  return {
    credentialId: r.id, orgRef: r.orgId, staffRef: r.staffId, kind: (r.kind === "SPECIALTY_CERTIFICATE" || r.kind === "SYNDICATE_REGISTRATION" || r.kind === "PROFESSIONAL_LICENCE" ? r.kind : "OTHER") as credentialExpiry.CredentialKind,
    issuer: r.issuer, number: r.number, status: (r.status === "REJECTED" ? "REVOKED" : r.status) as credentialExpiry.CredentialStatus,
    ...(r.issuedOn ? { issuedOn: r.issuedOn } : {}), ...(r.expiresOn ? { expiresOn: r.expiresOn } : {}), ...(r.verifiedBy ? { verifiedBy: r.verifiedBy } : {}),
    ...(r.verifiedAt ? { verifiedAt: r.verifiedAt.toISOString() } : {}), ...(r.scope ? { scope: r.scope } : {}),
  };
}

/** What a staff member may do on a date, per capability (the engine's capabilityRestrictions over the Lab rules). */
export function labRestrictions(rows: CredentialRow[], q: { orgId: string; staffId: string; on: string }) {
  return credentialExpiry.capabilityRestrictions(LAB_CAPABILITY_RULES, rows.map(toEngine), { orgRef: q.orgId, staffRef: q.staffId, on: q.on });
}

/** The ProviderCredentialStatusChanged kind for a Lab kind (every Lab kind exists in the contract enum). */
export const eventKind = (k: string) => ((LAB_CREDENTIAL_KINDS as readonly string[]).includes(k) ? k : "OTHER");
export const today = (d = new Date()) => d.toISOString().slice(0, 10);
