import { PayApiError, type ClientFetch } from "@kiorex/pay-contract/client";
import { ProviderError } from "../providers/http";
import { chargeSavedMethod, kiorlyPayConfig, toMinor, type KiorlyPayConfig } from "../providers/kiorly-pay";

/**
 * Charge seam for subscription renewals (Kiorly SaaS billing, operating model C). BILLING_MODE=mock (default): deterministic, no network.
 * BILLING_MODE=real: Kiorly Pay WS5. The renewal charges the lab's saved method at Kiorly Pay (MIT, consent recorded there) for the Kiorly SaaS
 * merchant (KIORLY_PAY_SAAS_ORG_ID), never the lab's own merchant, so SaaS money never enters the lab's patient ledger. The answer is only ever
 * "pending" or "failed": the invoice becomes PAID only when the signed PaymentIntentStatusChanged callback says SUCCEEDED
 * (SubscriptionService.applyRenewalOutcome). An unknown outcome (timeout, 5xx) stays pending and is never charged again under another key.
 */
export type ChargeRequest = { orgId: string; tokenRef: string; amount: string; currency: string; invoiceId: string; idempotencyKey: string };
export type ChargeResult = { providerRef: string; status: "succeeded" | "failed" | "pending" };
export const BILLING_CHARGE = Symbol("SUBSCRIPTION_BILLING_CHARGE");
export interface BillingChargePort { charge(req: ChargeRequest): Promise<ChargeResult>; }

/** Mock: a token containing "fail" is declined; same idempotency key => same result (replay safe). */
export class MockBillingCharge implements BillingChargePort {
  private readonly seen = new Map<string, ChargeResult>();
  async charge(req: ChargeRequest): Promise<ChargeResult> {
    const prev = this.seen.get(req.idempotencyKey);
    if (prev) return prev;
    const r: ChargeResult = { providerRef: `mock_${req.idempotencyKey}`, status: req.tokenRef.includes("fail") ? "failed" : "succeeded" };
    this.seen.set(req.idempotencyKey, r);
    return r;
  }
}

/** Answers that are a definite refusal (nothing was charged): the renewal fails and dunning takes over. Anything else is an unknown outcome. */
const REFUSED = new Set(["SAVED_METHOD_NOT_FOUND", "SAVED_METHOD_NOT_ACTIVE", "MIT_CONSENT_MISSING", "MERCHANT_SCOPE", "MERCHANT_NOT_CONFIGURED", "MERCHANT_NOT_ACTIVE", "CAPABILITY_NOT_AVAILABLE", "PROVIDER_LIFECYCLE", "INVALID_AMOUNT", "UNSUPPORTED_CURRENCY"]);

export class KiorlyPayBillingCharge implements BillingChargePort {
  /** Test seam for the Kiorly Pay HTTP call. */
  static fetchImpl?: ClientFetch;
  constructor(private readonly cfg: KiorlyPayConfig, private readonly enabled: (orgId: string) => Promise<boolean>, private readonly fetchImpl?: ClientFetch) {}
  async charge(req: ChargeRequest): Promise<ChargeResult> {
    if (!(await this.enabled(req.orgId))) throw new Error("KIORLY_PAY_DISABLED: BILLING_MODE=real charges renewals through Kiorly Pay, and lab.kiorly_pay is off for this organisation");
    try {
      const i = await chargeSavedMethod(this.cfg, { tokenId: req.tokenRef, payerOrgRef: req.orgId, amountMinor: toMinor(req.amount, req.currency), currency: req.currency, subjectId: req.invoiceId, idempotencyKey: req.idempotencyKey }, this.fetchImpl ?? KiorlyPayBillingCharge.fetchImpl);
      return { providerRef: i.id, status: i.status === "FAILED" || i.status === "CANCELED" ? "failed" : "pending" };
    } catch (e) {
      if (e instanceof PayApiError && e.status < 500 && REFUSED.has(e.body.code)) return { providerRef: "", status: "failed" };
      if (e instanceof ProviderError || (e instanceof PayApiError && e.status < 500)) throw e; // not configured, or our own request is wrong (signature, idempotency, feature off): an operator must look, nothing was charged
      return { providerRef: "", status: "pending" }; // timeout, network, 5xx: unknown outcome, never charged again under another key
    }
  }
}

export const billingChargeFromEnv = (env: NodeJS.ProcessEnv = process.env, deps: { enabled?: (orgId: string) => Promise<boolean>; fetchImpl?: ClientFetch } = {}): BillingChargePort =>
  env.BILLING_MODE === "real" ? new KiorlyPayBillingCharge(kiorlyPayConfig(env), deps.enabled ?? (async () => false), deps.fetchImpl) : new MockBillingCharge();

/** The port the app uses: BILLING_MODE is read at each charge (as PAYMENT_MODE is by PspAdapter), so a configuration change needs no restart. */
export class EnvSelectedBillingCharge implements BillingChargePort {
  private readonly mock = new MockBillingCharge();
  constructor(private readonly enabled: (orgId: string) => Promise<boolean>, private readonly env: NodeJS.ProcessEnv = process.env) {}
  charge(req: ChargeRequest): Promise<ChargeResult> {
    return (this.env.BILLING_MODE === "real" ? new KiorlyPayBillingCharge(kiorlyPayConfig(this.env), this.enabled) : this.mock).charge(req);
  }
}
