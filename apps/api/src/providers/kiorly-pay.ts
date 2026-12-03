import { createHash } from "node:crypto";
import { signControlPlaneRequest } from "@kiorex/contracts";
import { createPayClient, currencyExponent, IDEMPOTENCY_KEY_PATTERN, KIORLY_PAY_API_BASE_PATH, PayApiError, type ClientFetch, type PayClient, type PaymentIntentView } from "@kiorex/pay-contract/client";
import { ProviderError } from "./http";
import type { ChargeRequest, ChargeResult, PayLinkRequest, PayLinkResult, RefundRequest, RefundResult } from "./provider-types";
import type { PaymentProvider } from "./payment-provider";

/**
 * Kiorly Pay WS5 (mandate sections 7, 18, 21, 32): the Lab is a thin client of the Kiorex product payment API (`@kiorex/pay-contract/client`,
 * base /api/v1/kiorly-pay/v1, product-key HMAC). The Lab holds NO provider code, provider credential or card data: it sends a merchant reference,
 * an opaque subject id, an integer amount and a method family; Kiorly Pay routes. Payment and refund status come ONLY from the signed product
 * callbacks (PaymentIntentStatusChanged / PaymentRefundStatusChanged, see kiorly-pay-events.service.ts): a create or refund answer is never
 * treated as paid or refunded. Nothing clinical goes to the gateway: no description, no metadata, no patient name, phone, e-mail or test.
 *
 * Operating models are kept apart by merchant (the control plane gives each merchant its model and ledger book):
 *   A, standalone: merchantRef.orgId = the lab's organisation; subject lab_paylink:<PayLink id>; books into the Lab's own ledger.
 *   C, SaaS renewal: merchantRef.orgId = KIORLY_PAY_SAAS_ORG_ID (Kiorly's SaaS tenant); subject lab_subscription_invoice:<invoice id>; never touches the Lab's ledger.
 *
 * Env (names only in logs): KIORLY_PAY_API_URL, KIORLY_PAY_PRODUCT_KEY, KIORLY_PAY_PRODUCT_SECRET, KIORLY_PAY_CALLBACK_SECRET (+ _PREVIOUS for
 * rotation), KIORLY_PAY_SAAS_ORG_ID, KIORLY_PAY_RETURN_URL (defaults to PUBLIC_BASE_URL). Values come from the secret store at deploy time.
 */
export const KIORLY_PAY_FLAG = "lab.kiorly_pay";
export const SUBJECT_PAYLINK = "lab_paylink";
export const SUBJECT_SAAS_INVOICE = "lab_subscription_invoice";
/** The contract product code Kiorly Pay puts in merchantRef.product for the Lab's product key. */
export const CONTRACT_PRODUCT_LAB = "LAB";

type Env = Record<string, string | undefined>;
const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

export interface KiorlyPayConfig { apiUrl?: string; productKey?: string; productSecret?: string; callbackSecrets: string[]; saasOrgId?: string; returnUrl?: string; timeoutMs: number }
export function kiorlyPayConfig(env: Env = process.env): KiorlyPayConfig {
  return {
    apiUrl: clean(env.KIORLY_PAY_API_URL)?.replace(/\/+$/, ""),
    productKey: clean(env.KIORLY_PAY_PRODUCT_KEY),
    productSecret: clean(env.KIORLY_PAY_PRODUCT_SECRET),
    callbackSecrets: [clean(env.KIORLY_PAY_CALLBACK_SECRET), clean(env.KIORLY_PAY_CALLBACK_SECRET_PREVIOUS)].filter((x): x is string => !!x),
    saasOrgId: clean(env.KIORLY_PAY_SAAS_ORG_ID),
    returnUrl: clean(env.KIORLY_PAY_RETURN_URL) ?? clean(env.PUBLIC_BASE_URL),
    timeoutMs: Number(clean(env.KIORLY_PAY_TIMEOUT_MS) ?? 15000) || 15000,
  };
}
/** Names only, never values. Empty = ready. Checked when PAYMENT_MODE=real (startup and /health). */
export function kiorlyPayProblems(env: Env = process.env): string[] {
  const c = kiorlyPayConfig(env); const out: string[] = [];
  const need = (n: string, v: unknown) => { if (!v) out.push(`PAYMENT_MODE=real routes payments through Kiorly Pay but ${n} is not set`); };
  need("KIORLY_PAY_API_URL", c.apiUrl); need("KIORLY_PAY_PRODUCT_KEY", c.productKey); need("KIORLY_PAY_PRODUCT_SECRET", c.productSecret); need("KIORLY_PAY_CALLBACK_SECRET", c.callbackSecrets[0]);
  if (c.apiUrl) { try { const u = new URL(c.apiUrl); if (env.NODE_ENV === "production" && u.protocol !== "https:") out.push("KIORLY_PAY_API_URL must be https in production"); } catch { out.push("KIORLY_PAY_API_URL is not a valid URL"); } }
  for (const n of ["PAYMENT_API_URL", "PAYMENT_API_KEY", "PAYMENT_PROVIDER"]) if (clean(env[n])) out.push(`${n} is set but the Lab no longer calls a payment provider directly (Kiorly Pay WS5): remove it`);
  return out;
}

export function kiorlyPayClient(cfg: KiorlyPayConfig, fetchImpl?: ClientFetch): PayClient {
  if (!cfg.apiUrl || !cfg.productKey || !cfg.productSecret) throw new ProviderError("NOT_CONFIGURED", "Kiorly Pay is not configured (KIORLY_PAY_API_URL, KIORLY_PAY_PRODUCT_KEY, KIORLY_PAY_PRODUCT_SECRET)");
  return createPayClient({ baseUrl: cfg.apiUrl, productKey: cfg.productKey, productSecret: cfg.productSecret, signer: signControlPlaneRequest, fetch: fetchImpl, timeoutMs: cfg.timeoutMs });
}

/** Decimal major-unit string -> integer minor units with the ISO 4217 exponent (never a float round trip for the stored value). */
export function toMinor(amount: string, currency: string): number {
  const e = currencyExponent(currency);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) throw new ProviderError("INVALID_AMOUNT", "amount must be a positive decimal");
  const frac = (m[2] ?? "").padEnd(e, "0");
  if (frac.length > e && /[1-9]/.test(frac.slice(e))) throw new ProviderError("INVALID_AMOUNT", `amount has more than ${e} decimals for ${currency}`);
  return Number(m[1]) * 10 ** e + Number(frac.slice(0, e) || "0");
}
export function fromMinor(minor: number, currency: string): string {
  const e = currencyExponent(currency);
  return e === 0 ? String(minor) : (minor / 10 ** e).toFixed(e);
}
/** The API's Idempotency-Key pattern; a caller key outside it is replaced by a stable digest (same key in, same key out). */
export function apiKey(key: string): string {
  return IDEMPOTENCY_KEY_PATTERN.test(key) ? key : `lab:${createHash("sha256").update(key).digest("hex").slice(0, 48)}`;
}
function asProviderError(e: unknown): never {
  if (e instanceof PayApiError) throw new ProviderError(e.body.code, e.body.message ?? `Kiorly Pay answered ${e.status}`, e.status, e.status >= 500);
  if (e instanceof ProviderError) throw e;
  throw new ProviderError("NETWORK", `Kiorly Pay unreachable: ${(e as Error).message}`, undefined, true);
}
function checkoutUrl(i: PaymentIntentView): string {
  const a = i.nextAction;
  if (a && a.type === "redirect" && a.method !== "POST" && /^https?:\/\//.test(a.url)) return a.url;
  throw new ProviderError("BAD_RESPONSE", `Kiorly Pay returned no hosted checkout (next action ${a?.type ?? "none"})`);
}

/** Model A payments for one organisation (pay links and refunds). Charges with a raw token are not offered: card payments go through a link. */
export class KiorlyPayPaymentProvider implements PaymentProvider {
  readonly mode = "real" as const;
  readonly name = "kiorly-pay";
  constructor(private readonly client: PayClient, private readonly cfg: KiorlyPayConfig) {}

  async charge(_r: ChargeRequest): Promise<ChargeResult> {
    throw new ProviderError("UNSUPPORTED", "Card payments go through a Kiorly Pay link; the Lab takes no card token");
  }
  async createPayLink(r: PayLinkRequest): Promise<PayLinkResult> {
    if (!r.orgId) throw new ProviderError("BAD_REQUEST", "orgId is required");
    try {
      const i = await this.client.createIntent({
        merchantRef: { orgId: r.orgId }, subject: { type: SUBJECT_PAYLINK, id: r.reference }, amount: { amountMinor: toMinor(r.amount, r.currency), currency: r.currency },
        captureMode: "AUTO", method: "card", channel: "web", ...(this.cfg.returnUrl ? { returnUrl: this.cfg.returnUrl } : {}),
      }, { idempotencyKey: apiKey(r.idempotencyKey) });
      return { providerRef: i.id, payUrl: checkoutUrl(i), status: "PENDING" };
    } catch (e) { return asProviderError(e); }
  }
  /** Always PENDING: the refund is booked when the signed PaymentRefundStatusChanged SUCCEEDED arrives. */
  async refund(r: RefundRequest): Promise<RefundResult> {
    if (!r.orgId) throw new ProviderError("BAD_REQUEST", "orgId is required");
    try {
      const x = await this.client.createRefund(r.providerRef, { orgId: r.orgId, amountMinor: toMinor(r.amount, r.currency), reason: (r.reason ?? "refund").slice(0, 200) }, { idempotencyKey: apiKey(r.idempotencyKey) });
      return { providerRef: x.id, status: "PENDING" };
    } catch (e) { return asProviderError(e); }
  }
  /** Kiorly Pay callbacks have their own signed intake; nothing arrives on the legacy provider webhook. */
  parseWebhook(): never[] { return []; }
}

/**
 * Model C: charge a saved method for a SaaS renewal (MIT, with the payer's recorded consent at Kiorly Pay). Body as served from kiorex-platform 518c0ed3:
 * {orgId: the Kiorly SaaS merchant's tenant, customer: {orgRef: the lab's organisation}, amount, initiator, subject}. The 1.2.0 client has no call for the
 * served route POST saved-methods/{id}/charges yet, so this one request is signed here with the same signer and headers as the client
 * (temporary: replace with client.chargeSavedMethod when pay-contract adds it).
 */
export async function chargeSavedMethod(cfg: KiorlyPayConfig, x: { tokenId: string; payerOrgRef: string; amountMinor: number; currency: string; subjectId: string; idempotencyKey: string }, fetchImpl?: ClientFetch): Promise<PaymentIntentView> {
  if (!cfg.apiUrl || !cfg.productKey || !cfg.productSecret) throw new ProviderError("NOT_CONFIGURED", "Kiorly Pay is not configured");
  if (!cfg.saasOrgId) throw new ProviderError("NOT_CONFIGURED", "KIORLY_PAY_SAAS_ORG_ID is not set (the Kiorly SaaS merchant for renewals)");
  const path = `${KIORLY_PAY_API_BASE_PATH}/saved-methods/${encodeURIComponent(x.tokenId)}/charges`;
  const body = JSON.stringify({ orgId: cfg.saasOrgId, customer: { orgRef: x.payerOrgRef }, amount: { amountMinor: x.amountMinor, currency: x.currency }, initiator: "MIT", subject: { type: SUBJECT_SAAS_INVOICE, id: x.subjectId } });
  const signed = signControlPlaneRequest({ productKey: cfg.productKey, productSecret: cfg.productSecret, method: "POST", path, body });
  const f: ClientFetch = fetchImpl ?? ((u, i) => globalThis.fetch(u, i));
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), cfg.timeoutMs);
  try {
    const res = await f(`${cfg.apiUrl}${path}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json", ...signed.headers, "Idempotency-Key": apiKey(x.idempotencyKey) }, body, signal: ac.signal });
    const text = await res.text(); const json = text ? JSON.parse(text) : undefined;
    if (res.status >= 400) throw new PayApiError(res.status, json && typeof json.code === "string" ? json : { code: "INTERNAL", message: `HTTP ${res.status}` });
    return json as PaymentIntentView;
  } finally { clearTimeout(t); }
}
