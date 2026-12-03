import { ConflictException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { ClientFetch } from "@kiorex/pay-contract/client";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProviderError } from "../providers/http";
import { KIORLY_PAY_FLAG } from "../providers/kiorly-pay";
import { paymentProvider, routeOfMode, type PayRoute } from "../providers/payment-provider";
import type { PayLinkRequest, PayLinkResult, RefundRequest, RefundResult } from "../providers/provider-types";

export interface ChargeRequest {
  amount: number;
  currency: string;
  /** Opaque card token from the (mock) hosted fields. Raw card numbers are never accepted. */
  cardToken: string;
  idempotencyKey: string;
  reference?: string;
}
export interface ChargeResult {
  ok: boolean;
  pspRef?: string;
  error?: string;
}

/**
 * Payments port of the Lab (Kiorly Pay WS5). PAYMENT_MODE=mock|real (legacy PSP_MODE is the default).
 *   mock = deterministic fake, unchanged (token "tok_decline" declines, amounts ending .13 decline; the dev simulator posts the signed webhooks).
 *   real = Kiorly Pay product API (providers/kiorly-pay.ts). A NEW payment needs the flag lab.kiorly_pay for the organisation (launch-locked, OFF):
 *          off -> 503 KIORLY_PAY_DISABLED. A payment already made through Kiorly Pay keeps its route, so its refund goes through Kiorly Pay whatever the flag.
 * The Lab never calls a payment provider directly and never decides a payment outcome itself: status arrives by signed callback.
 */
@Injectable()
export class PspAdapter {
  /** Test seam for the Kiorly Pay HTTP client. */
  static fetchImpl?: ClientFetch;
  constructor(@Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService, @Inject(PrismaService) private readonly prisma: PrismaService) {}

  private provider(route: PayRoute) {
    try { return paymentProvider(process.env, PspAdapter.fetchImpl, route); }
    catch (e) { if (e instanceof ProviderError) throw new ServiceUnavailableException({ code: "PSP_NOT_CONFIGURED", message: e.message }); throw e; }
  }
  /** The route a new payment would take. */
  routeForNew(): PayRoute { return routeOfMode(process.env); }

  /** Refuses a NEW real payment while lab.kiorly_pay is off for the organisation. Mock mode is never gated. */
  async assertNewPaymentsAllowed(orgId: string): Promise<PayRoute> {
    const route = this.routeForNew();
    if (route === "MOCK") return route;
    const t = await this.prisma.tenant.findUnique({ where: { id: orgId }, select: { marketCode: true } });
    if (!t || !this.flags.evaluate(KIORLY_PAY_FLAG, { orgId, market: t.marketCode }).enabled) {
      throw new ServiceUnavailableException({ code: "KIORLY_PAY_DISABLED", message: "Online payments through Kiorly Pay are not enabled for this organisation" });
    }
    return route;
  }

  /** Counter card charge with a hosted-field token: mock only. Through Kiorly Pay, card payments use a pay link (hosted checkout). */
  async charge(req: ChargeRequest): Promise<ChargeResult> {
    if (/^\d{12,19}$/.test(req.cardToken)) return { ok: false, error: "raw card numbers are not accepted; use a token" };
    const route = this.routeForNew();
    if (route !== "MOCK") return { ok: false, error: "card_payments_use_pay_link" };
    const r = await this.provider(route).charge({ amount: req.amount.toFixed(2), currency: req.currency, method: "CARD", reference: req.reference ?? req.idempotencyKey, idempotencyKey: req.idempotencyKey, cardToken: req.cardToken });
    if (r.status === "CAPTURED") return { ok: true, pspRef: r.providerRef };
    return { ok: false, error: r.status === "PENDING" ? "payment_pending" : r.declineReason ?? "card_declined" };
  }

  /** Callers check assertNewPaymentsAllowed first (before any row is written). */
  async createPayLink(r: PayLinkRequest & { orgId: string }, route: PayRoute): Promise<PayLinkResult> {
    return this.provider(route).createPayLink(r);
  }

  /** Refund on the route the payment was made on. A link from before WS5 that was not a mock link cannot be refunded here (no provider code is left in the Lab). */
  async refund(r: RefundRequest & { orgId: string }, route: string | null): Promise<RefundResult> {
    const effective: PayRoute | null = route === "MOCK" || route === "KIORLY_PAY" ? route : r.providerRef.startsWith("mocklink_") ? "MOCK" : null;
    if (!effective) throw new ConflictException({ code: "LEGACY_PAYMENT_REFUND_AT_PROVIDER", message: "This payment was taken before Kiorly Pay; refund it at the provider and record the refund manually" });
    return this.provider(effective).refund(r);
  }
}
