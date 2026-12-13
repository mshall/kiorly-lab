import { KiorlyPayBillingCharge, ModeSelectedBillingCharge, type BillingChargePort, type KiorlyPayChargeSavedMethod } from "@kiorly/commerce-kernel";
import type { ClientFetch } from "@kiorly/pay-contract/client";
import { ProviderError } from "../providers/http";
import { chargeSavedMethod, kiorlyPayConfig } from "../providers/kiorly-pay";

/**
 * Renewal charges (Kiorly SaaS billing, operating model C) on @kiorly/commerce-kernel: BILLING_MODE is read at each charge (anything but "real" is the
 * kernel's deterministic mock); "real" charges the lab's saved method at Kiorly Pay (MIT) for the Kiorly SaaS merchant (KIORLY_PAY_SAAS_ORG_ID), never the
 * lab's own merchant, and only while lab.kiorly_pay is on for the organisation (live payments OFF otherwise). A real answer is only pending or failed:
 * the invoice is PAID by the signed PaymentIntentStatusChanged callback (SubscriptionEngine.applyRenewalOutcome).
 */
export const BILLING_CHARGE = Symbol("SUBSCRIPTION_BILLING_CHARGE");
export type { BillingChargePort };

/** Test seam for the Kiorly Pay HTTP call. */
export const LabKiorlyPay: { fetchImpl?: ClientFetch } = {};

/** The Lab's Kiorly Pay client call in the kernel's shape. A ProviderError (configuration missing, nothing sent) becomes the kernel's PROVIDER_NOT_CONFIGURED, so it is rethrown for an operator instead of being read as an unknown (pending) outcome. */
export function labChargeSavedMethod(env: NodeJS.ProcessEnv = process.env, fetchImpl?: ClientFetch): KiorlyPayChargeSavedMethod {
  return async (i) => {
    try { return await chargeSavedMethod(kiorlyPayConfig(env), i, fetchImpl ?? LabKiorlyPay.fetchImpl); }
    catch (e) {
      if (e instanceof ProviderError) throw Object.assign(new Error(`${e.code}: ${e.message}`), { code: "PROVIDER_NOT_CONFIGURED", providerCode: e.code });
      throw e;
    }
  };
}

export function labBillingCharge(enabled: (orgId: string) => Promise<boolean>, env: NodeJS.ProcessEnv = process.env): BillingChargePort {
  return new ModeSelectedBillingCharge(() => env.BILLING_MODE, () => new KiorlyPayBillingCharge(labChargeSavedMethod(env), enabled));
}
