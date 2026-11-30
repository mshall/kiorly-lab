/** Request builder for POST /patients/identity/match (the "possible existing patients" panel). Pure, so it is unit tested. */
export interface IdentityForm { fullName: string; phone: string; nationalId: string; dateOfBirth: string; sex: string }
export interface IdentityMatchBody { name?: string; phone?: string; nationalId?: string; dateOfBirth?: string; sex?: string }

const digits = (s: string) => s.replace(/[^\d٠-٩۰-۹]/g, "");

/** null until the form carries enough to search: a 14 digit national id, or at least two of name (3+ chars), phone (9+ digits) and date of birth. */
export function identityMatchBody(f: IdentityForm): IdentityMatchBody | null {
  const name = f.fullName.trim().length >= 3 ? f.fullName.trim() : undefined;
  const phone = digits(f.phone).length >= 9 ? f.phone.trim() : undefined;
  const nationalId = digits(f.nationalId).length === 14 ? f.nationalId.trim() : undefined;
  const dateOfBirth = /^\d{4}-\d{2}-\d{2}$/.test(f.dateOfBirth) ? f.dateOfBirth : undefined;
  if (!nationalId && [name, phone, dateOfBirth].filter(Boolean).length < 2) return null;
  return { name, phone, nationalId, dateOfBirth, sex: f.sex === "F" || f.sex === "M" ? f.sex : undefined };
}

export type IdentityOutcome = "VERIFIED_EXISTING" | "POSSIBLE_MATCH" | "CONFLICT" | "NO_MATCH" | "INSUFFICIENT_INFO";
export interface IdentityCandidate { id: string; mrn: string | null; outcome: IdentityOutcome; score: number; birthYear: number | null; reasons: Array<{ attribute: string; result: "agree" | "disagree" | "partial" | "missing" }>; masked: { name: string | null; phone: string | null; nationalId: string | null } }
export interface IdentityMatchResponse { outcome: IdentityOutcome; candidates: IdentityCandidate[] }
