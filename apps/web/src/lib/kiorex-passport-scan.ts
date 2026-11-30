/** Kiorex Digital Health Passport scan (provider side): pure helpers so they can be unit tested. The QR text is the token; it is never stored or logged. */
import type { IdentityCandidate } from "@/lib/identity-match";

export interface PassportDraft { fullName: string; nameAr?: string; nameEn?: string; phone?: string; dateOfBirth?: string; sex?: "F" | "M"; nationalIdLast4?: string }
export type PassportEndStatus = "DENIED" | "EXPIRED" | "REVOKED" | "ALREADY_DELIVERED";
export interface PassportPending { status: "PENDING_PATIENT_APPROVAL"; approvalId: string; pollAfterSeconds: number; expiresAt: string | null }
export interface PassportGranted {
  status: "GRANTED"; kiorexPatientRef: string; subjectKind: "SELF" | "DEPENDANT"; contactIsGuardian: boolean; grantedFields: string[]; notGrantedFields: string[];
  draft: PassportDraft | null; linkedPatientId: string | null; match: { outcome: string; candidates: IdentityCandidate[] };
}
export type PassportResponse = PassportPending | PassportGranted | { status: PassportEndStatus };

/** The scanned text, trimmed; null unless it has the shape of a Health Passport token (kxhp1.<payload>.<sig>; kxhp1.mock.* in mock mode). */
export function extractToken(raw: string): string | null {
  const t = raw.trim().replace(/^["']|["']$/g, "");
  return /^kxhp1\.[A-Za-z0-9_.-]{5,4000}$/.test(t) ? t : null;
}

/** Poll interval in ms: what the server asked for, clamped to 2..10 s. */
export const pollDelayMs = (seconds: number | undefined) => Math.min(10, Math.max(2, Number.isFinite(seconds) ? Number(seconds) : 3)) * 1000;

/** Fields of the registration form filled from a draft. Only what was granted is set; nothing else is touched. */
export function draftToForm(d: PassportDraft): { fullName: string; phone?: string; dateOfBirth?: string; sex?: string } {
  return { fullName: d.fullName, ...(d.phone ? { phone: d.phone } : {}), ...(d.dateOfBirth ? { dateOfBirth: d.dateOfBirth } : {}), ...(d.sex ? { sex: d.sex } : {}) };
}

export const FIELD_LABEL_KEYS: Record<string, string> = { name: "pat.passport.f.name", dob: "pat.passport.f.dob", sex: "pat.passport.f.sex", phone: "pat.passport.f.phone", nationalIdLast4: "pat.passport.f.nidLast4" };

/** Server error codes of the scan, kept as a closed list so every one has a localized message. */
export const PASSPORT_ERROR_CODES = ["PASSPORT_TOKEN_INVALID", "PASSPORT_TOKEN_EXPIRED", "PASSPORT_TOKEN_REPLAYED", "PASSPORT_TOKEN_REVOKED", "PASSPORT_WRONG_SCOPE", "PASSPORT_WRONG_PURPOSE", "PASSPORT_GRANT_REQUIRED", "PASSPORT_SUBJECT_UNAVAILABLE", "PASSPORT_APPROVAL_NOT_FOUND", "PASSPORT_DISABLED", "PASSPORT_NOT_AVAILABLE", "PASSPORT_RATE_LIMITED", "PASSPORT_UNREACHABLE", "PASSPORT_NOT_CONNECTED", "PASSPORT_REFUSED", "PASSPORT_REF_ALREADY_LINKED", "PATIENT_LINKED_TO_OTHER_PASSPORT"] as const;
