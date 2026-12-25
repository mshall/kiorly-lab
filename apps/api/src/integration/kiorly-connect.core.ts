import { createHash, createHmac, randomBytes } from "node:crypto";
import { INTAKE_PATH, deriveIntakeSigningKey, enrolmentIdOf, newIntakeNonce, signIntakeRequest } from "@kiorly/contracts";

/** Intake signing lives in kiorly-contracts (1.9.0): one implementation for Kiorly, Clinic, Pharmacy and Lab. Re-exported here so callers keep one import. */
export { deriveIntakeSigningKey, enrolmentIdOf, newIntakeNonce };

/**
 * Shared by Kiorly Pharmacy and Kiorly Lab (identical copy in both repos, only the default port differs) "Connect to Kiorly" (ADR-040). Pure helpers, no I/O.
 * The request to Kiorly is signed `sha256=HMAC(key, `${ts}.${rawBody}`)` where key = sha256 hex of the enrolment code (first request) or the issued intake key (later requests); see `intakeHeaders`.
 */
export type StepStatus = "done" | "action_needed" | "waiting_kiorly" | "blocked";
export type ConnectStatus = "STANDALONE" | "CONSENTED" | "REQUESTED" | "CHANGES_REQUESTED" | "REJECTED" | "APPROVED" | "PAUSED";
export interface ConnectStep { key: string; status: StepStatus; optional?: boolean; link?: string; detail?: Record<string, unknown> }
export const MARKETPLACE_TERMS_VERSION = "2026-11";

/**
 * Intake authentication (kiorly-contracts 1.9.0 `intake.ts`, imported, not copied): the FIRST request is signed with the one-time enrolment code that Kiorly ops hand over
 * (`kxe_<id>.<secret>`), later requests with the intake key Kiorly returned once (`kxi_...`). HMAC key = hex(sha256(secret)); body carries a single-use nonce.
 */
export const isEnrolmentCode = (code: unknown): code is string => typeof code === "string" && !!enrolmentIdOf(code);
export const intakeHeaders = (secret: string, ts: number, body: string, enrolmentCode?: string): Record<string, string> => signIntakeRequest({ secret, body, timestamp: ts, enrolmentCode });

/** Kiorly answers status polls to whoever knows this token. Derived (not stored): HMAC of the org id under the integration KEK. */
export const deriveStatusToken = (kek: string, orgId: string) => createHmac("sha256", createHash("sha256").update(kek).digest()).update(`kiorly-connect-status:${orgId}`).digest("base64url");
export const newClientKey = (prefix: string) => `${prefix}_${randomBytes(9).toString("hex")}`;
export const newSecret = () => randomBytes(32).toString("base64url");
/** Kiorly API base for the intake; the pharmacy / lab only ever stores a host. */
export const marketplaceHost = (env: Record<string, string | undefined> = process.env) => (env.KIORLY_MARKETPLACE_BASE_URL?.trim() || env.KIORLY_BASE_URL || env.KIORLY_API_URL || "http://localhost:4000").replace(/\/+$/, "").replace(/\/api\/v1$/, "");
/**
 * W454 (Business-without-Marketplace): is a Kiorly host actually configured? An explicit `KIORLY_BASE_URL` / `KIORLY_API_URL`, or any non-production
 * environment (the local default host is only a developer convenience). A production deployment that sets neither has no Marketplace to talk to, so the
 * connection request answers `KIORLY_NOT_CONFIGURED` instead of creating an integration client for, and sending a signed request to, a loopback address.
 */
export const marketplaceConfigured = (env: Record<string, string | undefined> = process.env): boolean => !!(env.KIORLY_MARKETPLACE_BASE_URL?.trim() || env.KIORLY_BASE_URL?.trim() || env.KIORLY_API_URL?.trim()) || env.NODE_ENV !== "production";
export const intakeUrl = (host: string) => `${host}/api/v1${INTAKE_PATH}`;
export const publicApiBase = (env: Record<string, string | undefined> = process.env) => (env.PUBLIC_API_BASE_URL ?? `http://localhost:${env.PORT ?? "3200"}`).replace(/\/+$/, "");

/** Payout details are a placeholder: a short label only. Anything that looks like an account / card / IBAN number is refused so no bank data is ever stored here. */
export function validatePayoutLabel(label: unknown): { ok: true; value: string } | { ok: false; code: "PAYOUT_LABEL_INVALID" | "PAYOUT_LOOKS_LIKE_ACCOUNT_NUMBER" } {
  if (typeof label !== "string") return { ok: false, code: "PAYOUT_LABEL_INVALID" };
  const v = label.trim();
  if (v.length < 2 || v.length > 40) return { ok: false, code: "PAYOUT_LABEL_INVALID" };
  if (/\d{6,}/.test(v.replace(/[\s-]/g, "")) || /\b[A-Za-z]{2}\d{2}[A-Za-z0-9]{8,}/.test(v)) return { ok: false, code: "PAYOUT_LOOKS_LIKE_ACCOUNT_NUMBER" };
  return { ok: true, value: v };
}

export const progressPct = (steps: ConnectStep[]) => { const req = steps.filter((s) => !s.optional); return Math.round((req.filter((s) => s.status === "done").length / req.length) * 100); };
/** Request to go live is available when every prerequisite step is done and nothing has been sent yet (or Kiorly asked for changes). */
export const canRequest = (steps: ConnectStep[], status: ConnectStatus) => (status === "CONSENTED" || status === "CHANGES_REQUESTED" || status === "REJECTED") && steps.filter((s) => !s.optional && !["request", "live"].includes(s.key)).every((s) => s.status === "done");
