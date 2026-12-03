import { createHash } from "node:crypto";
import type { ClientFetch } from "@kiorex/pay-contract/client";
import { providerMode } from "./provider-env";
import type { CanonicalEvent, ChargeRequest, ChargeResult, PayLinkRequest, PayLinkResult, RefundRequest, RefundResult } from "./provider-types";
import { paymentMapping as M } from "./mapping/payment.mapping";
import { KiorlyPayPaymentProvider, kiorlyPayClient, kiorlyPayConfig } from "./kiorly-pay";

/** Port: payments. mock = deterministic fake; real = Kiorly Pay (the Lab never calls a payment provider directly: Kiorly Pay WS5, mandate section 7). */
export interface PaymentProvider {
  readonly mode: "mock" | "real";
  readonly name: string;
  charge(r: ChargeRequest): Promise<ChargeResult>;
  createPayLink(r: PayLinkRequest): Promise<PayLinkResult>;
  refund(r: RefundRequest): Promise<RefundResult>;
  parseWebhook(json: unknown): CanonicalEvent[];
}

const h = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/**
 * Deterministic fake. Amounts ending `.13` are declined; a wallet charge needs `walletRef`; token `tok_decline` declines.
 * Pay links get a local mock URL; their outcome is driven by the dev webhook simulator.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly mode = "mock" as const;
  readonly name = "mock";
  constructor(private readonly publicBaseUrl = "http://localhost:5193") {}
  async charge(r: ChargeRequest): Promise<ChargeResult> {
    const providerRef = `mockpsp_${h(`${r.idempotencyKey}:${r.method}`)}`;
    if (r.amount.endsWith(".13") || r.cardToken === "tok_decline") return { status: "DECLINED", providerRef, declineReason: r.cardToken === "tok_decline" ? "card_declined" : "MOCK_DECLINED" };
    if (r.method === "WALLET" && !r.walletRef) return { status: "DECLINED", providerRef, declineReason: "WALLET_REF_REQUIRED" };
    return { status: "CAPTURED", providerRef };
  }
  async createPayLink(r: PayLinkRequest): Promise<PayLinkResult> {
    const providerRef = `mocklink_${h(r.idempotencyKey)}`;
    return { providerRef, payUrl: `${this.publicBaseUrl}/mock-pay/${providerRef}`, status: "PENDING" };
  }
  async refund(r: RefundRequest): Promise<RefundResult> {
    return { providerRef: `mockrefund_${h(`${r.providerRef}:${r.idempotencyKey}`)}`, status: "SUCCEEDED" };
  }
  parseWebhook(json: unknown): CanonicalEvent[] { return M.parseWebhook(json); }
}

/** Route of a payment, stored on the pay link so history stays serviceable when configuration changes. */
export type PayRoute = "MOCK" | "KIORLY_PAY";
export const routeOfMode = (env: Record<string, string | undefined> = process.env): PayRoute => (providerMode("PAYMENT", env) === "real" ? "KIORLY_PAY" : "MOCK");

/** The provider for a route. Kiorly Pay needs its configuration; whether a NEW payment may use it is the flag's decision (PspAdapter). */
export function paymentProvider(env: Record<string, string | undefined> = process.env, fetchImpl?: ClientFetch, route: PayRoute = routeOfMode(env)): PaymentProvider {
  if (route === "MOCK") return new MockPaymentProvider(env.PUBLIC_BASE_URL?.replace(/\/+$/, ""));
  const cfg = kiorlyPayConfig(env);
  return new KiorlyPayPaymentProvider(kiorlyPayClient(cfg, fetchImpl), cfg);
}
