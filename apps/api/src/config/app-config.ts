import { kiorlyOutboxUrl } from "../common/kiorly-peer";
import { providerMode } from "../providers/provider-env";
/** Central, lazily-read configuration. Every third-party provider has MODE=mock|real (default mock). */
export const DEFAULT_PUBLIC_BASE_URL = "http://localhost:5193";
export type Mode = "mock" | "real";
const mode = (v: string | undefined): Mode => (v === "real" ? "real" : "mock");

export const appConfig = {
  isProd: () => process.env.NODE_ENV === "production",
  isTest: () => process.env.NODE_ENV === "test",
  /** `dev` (local, non-production), `oidc` (Passport only), `both` (explicit: e-mail + password AND Passport side by side, allowed in production). */
  authMode: (): "dev" | "oidc" | "both" => (process.env.AUTH_MODE === "oidc" ? "oidc" : process.env.AUTH_MODE === "both" ? "both" : "dev"),
  /** E-mail + password sign-in offered (`dev` and `both`). */
  localLogin: () => process.env.AUTH_MODE !== "oidc",
  /** Wrong-password lockout: threshold (3..20, default 5) and minutes (1..240, default 15). A hard range, not a switch. */
  loginLockThreshold: () => Math.min(20, Math.max(3, Math.floor(Number(process.env.LAB_LOGIN_LOCK_THRESHOLD) || 5))),
  loginLockMinutes: () => Math.min(240, Math.max(1, Math.floor(Number(process.env.LAB_LOGIN_LOCK_MINUTES) || 15))),
  /**
   * HS256 secret for dev tokens and the Passport web session. Outside production a dev default exists; in production it is REQUIRED
   * (`JWT_SECRET` as injected by the infra secret, or `AUTH_JWT_SECRET`) so sessions are never signed with a well-known key.
   */
  jwtDevSecret: () => {
    const s = process.env.JWT_DEV_SECRET || process.env.AUTH_JWT_SECRET || process.env.JWT_SECRET;
    if (s) return s;
    if (process.env.NODE_ENV === "production") throw new Error("JWT_SECRET (or AUTH_JWT_SECRET) is required in production");
    return "dev-only-secret-change-me-dev-only-secret";
  },
  oidcIssuer: () => process.env.KIORLY_OIDC_ISSUER?.replace(/\/+$/, ""),
  oidcAudience: () => process.env.KIORLY_OIDC_AUDIENCE ?? "kiorly-lab",
  mfaEnforced: () => process.env.FORCE_PRIVILEGED_MFA === "true" || process.env.NODE_ENV === "production",
  /** IANA zone defining "today" for lab-facing day boundaries (mobile summary). The lab has no per-lab timezone column yet; Egypt market default. */
  labTimezone: () => process.env.LAB_TIMEZONE?.trim() || "Africa/Cairo",
  /** Base of every patient-facing link the Lab emits (secure report link `/r/:token`, `/verify/:id`, mock pay). Dev default = the Lab web dev server (:5193). Set PUBLIC_BASE_URL per environment. */
  publicBaseUrl: () => (process.env.PUBLIC_BASE_URL?.trim() || DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, ""),
  /**
   * ADR-064: HMAC key that seals each report version's identity and content hash (platform integrity attestation, NOT a legal signature). Outside production a dev
   * key exists. In production there is NO default: when it is unset or shorter than 32 characters new report versions are stored as HASH_ONLY and never presented as attested.
   * D-L10 replaces this with a KMS-held key behind the same functions.
   */
  reportAttestationKey: (): { key: string; kid: string } | null => {
    const k = process.env.REPORT_ATTESTATION_KEY?.trim();
    if (k && k.length >= 32) return { key: k, kid: process.env.REPORT_ATTESTATION_KID?.trim() || "k1" };
    if (process.env.NODE_ENV === "production") return null;
    return { key: "dev-only-report-attestation-key-not-for-production", kid: "dev" };
  },
  /** Key for a stored `attestationKid`: the current key, or a retired one still listed in REPORT_ATTESTATION_OLD_KEYS (`kid:key,kid:key`, each key >= 32 chars). Rotating never invalidates old attestations while the old key stays listed. */
  reportAttestationKeyFor: (kid: string | null | undefined): string | null => {
    if (!kid) return null;
    const cur = appConfig.reportAttestationKey();
    if (cur && cur.kid === kid) return cur.key;
    for (const part of (process.env.REPORT_ATTESTATION_OLD_KEYS ?? "").split(",")) {
      const i = part.indexOf(":");
      if (i > 0 && part.slice(0, i).trim() === kid && part.slice(i + 1).trim().length >= 32) return part.slice(i + 1).trim();
    }
    return null;
  },
  storageDir: () => process.env.STORAGE_DIR ?? "./.data/storage",
  /** Legacy aggregate: "real" when ANY of SMS/EMAIL/WHATSAPP is real (per-channel switches: SMS_MODE, EMAIL_MODE, WHATSAPP_MODE). */
  messagingMode: (): Mode => (["SMS", "EMAIL", "WHATSAPP"] as const).some((k) => providerMode(k) === "real") ? "real" : "mock",
  pspMode: (): Mode => providerMode("PAYMENT"),
  storageMode: (): Mode => providerMode("STORAGE"),
  analyzerMode: () => mode(process.env.ANALYZER_MODE),
  kiorlyMode: () => mode(process.env.KIORLY_MODE),
  /** W484: `null` in production when no Kiorly host is configured (was a loopback default in every environment). */
  kiorlyWebhookUrl: (): string | null => kiorlyOutboxUrl("/api/v1/webhooks/lab", null),
  kiorlyWebhookSecret: () => process.env.KIORLY_WEBHOOK_SECRET ?? "kx_dev_lab_webhook_secret",
  flagsWebhookSecret: () => process.env.KIORLY_FLAGS_WEBHOOK_SECRET ?? process.env.KIORLY_PRODUCT_SECRET ?? "ff_dev_secret_change_me",
  /** Platform key-encryption-key for integration client secrets (dev default only). */
  kek: () => process.env.INTEGRATION_KEK ?? "dev-kek-change-me-dev-kek-change-me!",
  /** E46: electronic-order intake through the inbound inbox (retry, dead-letter, replay). OFF unless exactly "on". */
  inboxElectronicOrders: () => process.env.LAB_INBOX_ELECTRONIC_ORDERS === "on",
  /** G-P0-01: OFF by default. `on` also sends report events to the ordering Kiorly Clinic (its configured, signed callback), besides Kiorly. */
  clinicEvents: () => (process.env.LAB_CLINIC_EVENTS ?? "").trim().toLowerCase() === "on",
  /** E22: critical-value and delta-check rules change only through approved versions (maker-checker). OFF unless exactly "on". */
  safetyRuleApproval: () => process.env.LAB_SAFETY_RULE_APPROVAL === "on",
  /** E19: purpose-bound patient consent in front of lab-to-lab sharing (referral data out, results back). OFF unless exactly "on". */
  consentCheck: () => process.env.LAB_CONSENT_CHECK === "on",
  timersEnabled: () => process.env.TIMERS_ENABLED !== "false" && process.env.NODE_ENV !== "test",
  reportLinkTtlDays: () => Number(process.env.REPORT_LINK_TTL_DAYS ?? 30),
};
