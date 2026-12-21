import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { validateEvent, verifyWebhook } from "@kiorly/contracts";
import { AuditService } from "../audit/audit.service";
import { PayLinksService } from "../modules/business/paylinks.service";
import { PrismaService } from "../prisma/prisma.service";
import { SubscriptionService } from "../subscription/subscription.service";
import { CONTRACT_PRODUCT_LAB, SUBJECT_PAYLINK, SUBJECT_SAAS_INVOICE, fromMinor, kiorlyPayConfig } from "./kiorly-pay";

const TYPES = ["PaymentIntentStatusChanged", "PaymentRefundStatusChanged"] as const;
type Envelope = { eventId: string; type: string; data: Record<string, any> };
const SYSTEM = "system:kiorly-pay";

/**
 * Signed Kiorly Pay product callbacks (Kiorly Pay WS5; contract events of @kiorly/contracts 1.46+, delivered by kiorly-marketplace WS2 with signWebhook
 * and the Lab's callback secret). The ONLY source of payment and refund status for payments made through Kiorly Pay: verify the raw body ->
 * validate the contract event -> check the merchant reference -> dedupe on eventId -> apply. Ids, states and integer minor amounts only.
 *
 *   lab_paylink (model A, merchantRef.orgId = the link's organisation): SUCCEEDED books ONE payment on the invoice (PayLinksService.onPaid, the Lab's
 *     own ledger); FAILED / CANCELED close the link; refund SUCCEEDED / FAILED finish the refund in flight.
 *   lab_subscription_invoice (model C, merchantRef.orgId = KIORLY_PAY_SAAS_ORG_ID): SubscriptionService.applyRenewalOutcome; never the lab's ledger.
 * Wrong product, wrong organisation or a reference that does not match is refused (4xx, not retried). Unknown states are acknowledged and ignored.
 * A callback that arrives before the Lab recorded the reference it answers is refused 503 so Kiorly Pay retries it.
 */
@Injectable()
export class KiorlyPayEventsService {
  private readonly log = new Logger(KiorlyPayEventsService.name);
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PayLinksService) private readonly payLinks: PayLinksService,
    @Inject(SubscriptionService) private readonly subs: SubscriptionService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async ingest(rawBody: string, headers: Record<string, unknown>) {
    const cfg = kiorlyPayConfig();
    if (!cfg.callbackSecrets.length) throw new ServiceUnavailableException({ code: "WEBHOOK_NOT_CONFIGURED", message: "KIORLY_PAY_CALLBACK_SECRET is not set" });
    const h = (n: string) => { const v = headers[n.toLowerCase()]; return Array.isArray(v) ? String(v[0]) : v === undefined ? undefined : String(v); };
    const ok = cfg.callbackSecrets.some((secret) => verifyWebhook({ secret, body: rawBody, timestamp: h("x-kiorly-timestamp"), signature: h("x-kiorly-signature") }).ok);
    if (!ok) throw new UnauthorizedException({ code: "INVALID_WEBHOOK_SIGNATURE" });
    let env: Envelope;
    try { env = JSON.parse(rawBody); } catch { throw new BadRequestException({ code: "INVALID_JSON" }); }
    if (!env || typeof env.eventId !== "string" || !env.eventId) throw new BadRequestException({ code: "INVALID_EVENT" });
    if (!(TYPES as readonly string[]).includes(env.type)) return { ignored: true, reason: "EVENT_TYPE_NOT_HANDLED" }; // 2xx: Kiorly Pay must not retry it
    const v = validateEvent(env.type as never, env);
    if (!v.valid) throw new BadRequestException({ code: "EVENT_CONTRACT_VIOLATION", errors: (v as { errors?: unknown }).errors });
    const d = env.data;
    if (d.merchantRef?.product !== CONTRACT_PRODUCT_LAB) throw new UnprocessableEntityException({ code: "NOT_A_LAB_PAYMENT" });
    try { await this.prisma.providerWebhookEvent.create({ data: { kind: "KIORLY_PAY", eventId: env.eventId, type: env.type } }); }
    catch { return { duplicate: true, eventId: env.eventId }; }
    try {
      const outcome = await this.apply(env.type as (typeof TYPES)[number], d, cfg.saasOrgId);
      return { applied: outcome === "APPLIED", outcome, eventId: env.eventId };
    } catch (e) {
      await this.prisma.providerWebhookEvent.deleteMany({ where: { kind: "KIORLY_PAY", eventId: env.eventId } }); // a retry is applied again
      throw e;
    }
  }

  private async apply(type: (typeof TYPES)[number], d: Record<string, any>, saasOrgId: string | undefined): Promise<"APPLIED" | "IGNORED"> {
    const subject = d.subject as { type: string; id: string };
    if (subject.type === SUBJECT_PAYLINK) return this.applyPayLink(type, d, subject.id);
    if (subject.type === SUBJECT_SAAS_INVOICE) {
      if (!saasOrgId || d.merchantRef.orgId !== saasOrgId) throw new UnprocessableEntityException({ code: "MERCHANT_MISMATCH", message: "A renewal must be paid to the Kiorly SaaS merchant" });
      if (type !== "PaymentIntentStatusChanged") return "IGNORED"; // SaaS refunds are Kiorly's, recorded on the platform
      const outcome = d.status === "SUCCEEDED" ? "SUCCEEDED" : d.status === "FAILED" || d.status === "CANCELED" ? "FAILED" : null;
      if (!outcome) return "IGNORED";
      if (!(await this.subs.applyRenewalOutcome(subject.id, d.intentId, outcome))) throw new UnprocessableEntityException({ code: "INVOICE_NOT_FOUND" });
      return "APPLIED";
    }
    return "IGNORED";
  }

  private async applyPayLink(type: (typeof TYPES)[number], d: Record<string, any>, linkId: string): Promise<"APPLIED" | "IGNORED"> {
    const link = await this.prisma.payLink.findUnique({ where: { id: linkId } });
    if (!link) throw new UnprocessableEntityException({ code: "PAYLINK_NOT_FOUND" });
    if (link.orgId !== d.merchantRef.orgId) { // tenant isolation: a callback can only touch its own organisation's link
      await this.audit.record({ orgId: link.orgId, actorId: SYSTEM, action: "paylink.callback_org_mismatch", entityType: "Invoice", entityId: link.invoiceId, meta: { linkId } });
      throw new UnprocessableEntityException({ code: "MERCHANT_MISMATCH" });
    }
    if (link.route !== "KIORLY_PAY") throw new UnprocessableEntityException({ code: "NOT_A_KIORLY_PAY_LINK" });
    if (link.currency !== d.currency) throw new UnprocessableEntityException({ code: "CURRENCY_MISMATCH" });
    if (link.providerRef && link.providerRef !== d.intentId) throw new UnprocessableEntityException({ code: "REFERENCE_MISMATCH" });
    if (type === "PaymentIntentStatusChanged") {
      if (!link.providerRef) await this.prisma.payLink.updateMany({ where: { id: link.id, providerRef: null }, data: { providerRef: d.intentId } }); // the callback may beat the create answer
      if (d.status === "SUCCEEDED") return (await this.payLinks.onPaid(d.intentId, fromMinor(d.amountMinor, d.currency))) ? "APPLIED" : "IGNORED";
      if (d.status === "FAILED" || d.status === "CANCELED") return (await this.payLinks.onNotPaid(d.intentId, "FAILED", d.failureClass ? `KIORLY_PAY_${d.failureClass}` : undefined)) ? "APPLIED" : "IGNORED";
      return "IGNORED"; // REQUIRES_*, PROCESSING, AUTHORIZED, UNKNOWN: wait; refunds are applied from their own event
    }
    if (d.status === "REQUESTED") return "IGNORED";
    const inFlight = await this.prisma.payLink.findFirst({ where: { id: link.id, refundRef: d.refundId } });
    const finished = { kind: "KIORLY_PAY_REFUND", eventId: d.refundId };
    if (!inFlight) { // already finished (marker), or Kiorly Pay answered before the Lab stored the refund id: retry until it is stored
      if (await this.prisma.providerWebhookEvent.findUnique({ where: { kind_eventId: finished } })) return "IGNORED";
      throw new ServiceUnavailableException({ code: "REFUND_NOT_YET_RECORDED" });
    }
    await this.prisma.providerWebhookEvent.createMany({ data: [{ ...finished, type: d.status }], skipDuplicates: true }); // a refund is finished once
    if (d.status === "SUCCEEDED") return (await this.payLinks.onRefundSucceeded(d.refundId)) ? "APPLIED" : "IGNORED";
    return (await this.payLinks.onRefundFailed(d.refundId, "KIORLY_PAY_REFUND_FAILED")) ? "APPLIED" : "IGNORED";
  }
}
