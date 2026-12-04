import { Inject, Injectable, Logger } from "@nestjs/common";
import { KernelError, MoneyError, SubscriptionEngine, computeDowngradeImpact, policyFromJson, type BillingChargePort, type DowngradeReason, type SubscriptionPolicy } from "@kiorly/commerce-kernel";
import type { Edition } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { DomainError, forbidden } from "./errors";
import type { AuthUser } from "../auth/auth.types";
import { LAB_PLAN_CATALOG } from "../kernel-adapter/plan-catalog";
import type { Capability } from "../kernel-adapter/ports";
import { BILLING_CHARGE } from "./billing";
import { PrismaSubscriptionStore } from "./prisma-subscription-store";

/**
 * SUB-01 for the Lab on @kiorly/commerce-kernel: the kernel's SubscriptionEngine owns the lifecycle (activation, renewal, dunning, downgrade to Lite with a
 * read-only grace window, the signed Kiorly Pay renewal callback) over the Lab's tables (PrismaSubscriptionStore). The Lab keeps what is the product's:
 * who may change the plan (OWNER only), the HTTP shapes, the plan comparison with its PlanPrice display, and the invoice and notice lists.
 */
@Injectable()
export class SubscriptionService {
  private readonly log = new Logger(SubscriptionService.name);
  readonly engine: SubscriptionEngine<Capability>;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) audit: AuditService,
    @Inject(BILLING_CHARGE) billing: BillingChargePort,
  ) {
    this.engine = new SubscriptionEngine<Capability>({
      store: new PrismaSubscriptionStore(prisma, audit), billing, catalog: LAB_PLAN_CATALOG, policy: () => this.policy(), usage: (orgId) => this.usage(orgId),
      hooks: { onHookError: (e, where) => this.log.warn(`subscription ${where}: ${e instanceof Error ? e.message : String(e)}`) },
    });
  }

  policy(): SubscriptionPolicy { return policyFromJson(process.env.SUBSCRIPTION_POLICY_JSON); }
  private assertManager(u: AuthUser) { if (u.role !== "OWNER") throw forbidden("OWNER_ONLY", "Only the lab owner can change the subscription"); }
  /** Kernel and money errors in the Lab's uniform error shape. */
  private async k<T>(f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      if (e instanceof KernelError) throw new DomainError(e.code, e.message, e.httpStatus, e.details);
      if (e instanceof MoneyError) throw new DomainError(e.code, e.message, 422);
      throw e;
    }
  }

  ensure(orgId: string) { return this.engine.ensure(orgId); }

  async usage(orgId: string) {
    const [users, branches] = await Promise.all([this.prisma.staffUser.count({ where: { orgId, active: true } }), this.prisma.lab.count({ where: { orgId } })]);
    return { users, branches };
  }

  impact(orgId: string, to?: Edition) { return this.k(() => this.engine.impact(orgId, to ?? "LITE")); }

  /** Display price (Decimal, as stored); the engine reads the same rows in minor units. */
  async priceFor(edition: Edition, marketCode: string, interval: string) {
    const now = new Date();
    return this.prisma.planPrice.findFirst({ where: { edition, marketCode, interval, validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] }, orderBy: [{ validFrom: "desc" }, { priceVersion: "desc" }] });
  }

  state(u: AuthUser) { return this.k(() => this.engine.view(u.orgId, { isOwner: u.role === "OWNER" })); }

  /** Plan comparison. Every value comes from the kernel plan catalogue and PlanPrice; a missing price is `price: null` (NEEDS_HUMAN), never invented. */
  async compare(u: AuthUser) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    const usage = await this.usage(u.orgId);
    const policy = this.policy();
    const shape = (e: string) => { const p = LAB_PLAN_CATALOG.get(e); return { edition: p.edition, maxUsers: p.maxUsers, maxBranches: p.maxBranches, capabilities: [...p.capabilities] }; };
    const out = [];
    for (const p of LAB_PLAN_CATALOG.plans) {
      const edition = p.edition as Edition;
      const price = await this.priceFor(edition, t.marketCode, "MONTHLY");
      const annual = await this.priceFor(edition, t.marketCode, "ANNUAL");
      const relation = LAB_PLAN_CATALOG.relation(t.edition, edition);
      out.push({
        edition, relation, maxUsers: p.maxUsers, maxBranches: p.maxBranches, capabilities: [...p.capabilities], addOns: [...p.addOns],
        prices: [price, annual].filter(Boolean).map((x) => ({ interval: x!.interval, amount: x!.amount.toFixed(2), currency: x!.currency })),
        priceNeedsHuman: edition !== "LITE" && !price,
        downgradeImpact: relation === "DOWNGRADE" ? computeDowngradeImpact(shape(t.edition), shape(edition), usage, policy.liteReadOnlyGraceDays) : null,
      });
    }
    return { currentEdition: t.edition, usage, taxLine: policy.taxRatePercent > 0 ? { ratePercent: policy.taxRatePercent } : null, plans: out };
  }

  async setAutoRenew(u: AuthUser, body: { enabled: boolean; confirmDowngrade?: boolean }) {
    this.assertManager(u);
    await this.k(() => this.engine.setAutoRenew(u.orgId, body, u.staffId));
    return this.state(u);
  }

  /** The web sends only a provider token reference and last4 (never a card number; the kernel refuses one). */
  async setPaymentMethod(u: AuthUser, body: { tokenRef: string; brand?: string; last4: string; expMonth?: number; expYear?: number }) {
    this.assertManager(u);
    await this.k(() => this.engine.setPaymentMethod(u.orgId, body, u.staffId));
    return this.state(u);
  }

  async forceAutoRenew(orgId: string, force: "ON" | "OFF" | null, reason: string, actorId: string) {
    await this.k(() => this.engine.forceAutoRenew(orgId, force, reason, actorId));
    return { orgId, autoRenewForced: force };
  }

  downgradeToLite(orgId: string, reason: DowngradeReason, actorId: string | null, now = new Date()): Promise<boolean> {
    return this.k(() => this.engine.downgradeToLite(orgId, reason, actorId, now));
  }

  async reactivate(u: AuthUser, body: { edition?: Edition; interval?: "MONTHLY" | "ANNUAL" } = {}) {
    this.assertManager(u);
    const r = await this.k(() => this.engine.activate(u.orgId, body, u.staffId));
    return { reactivated: r.activated, needsPaymentMethod: r.needsPaymentMethod, state: await this.state(u) };
  }

  async listInvoices(orgId: string) {
    const rows = await this.prisma.subscriptionInvoice.findMany({ where: { orgId }, orderBy: { issuedAt: "desc" }, take: 24 });
    return rows.map((r) => ({ id: r.id, number: r.number, periodKey: r.periodKey, status: r.status, currency: r.currency, subtotal: r.subtotal.toFixed(2), tax: r.tax.toFixed(2), total: r.total.toFixed(2), issuedAt: r.issuedAt.toISOString(), paidAt: r.paidAt?.toISOString() ?? null }));
  }
  async listNotices(orgId: string) {
    return (await this.prisma.subscriptionNotice.findMany({ where: { orgId }, orderBy: { createdAt: "desc" }, take: 50 })).map((n) => ({ id: n.id, kind: n.kind, notBefore: n.notBefore.toISOString(), payload: n.payload }));
  }

  /** `scope.orgIds` limits the pass to those organisations (tests, the dev trigger); the scheduler always runs it for everyone. Per-organisation errors are logged. */
  async runDaily(now = new Date(), scope: { orgIds?: string[] } = {}) {
    const { errors, ...out } = await this.engine.runDaily(now, scope);
    for (const e of errors) this.log.warn(`subscription ${e.orgId}: ${e.error}`);
    return out;
  }

  /** Kiorly Pay WS5 (model C): the signed renewal callback. A late SUCCEEDED after a downgrade goes to staff review (paid_after_downgrade), never a silent renewal. */
  applyRenewalOutcome(invoiceId: string, intentId: string, outcome: "SUCCEEDED" | "FAILED", now = new Date()) {
    return this.engine.applyRenewalOutcome(invoiceId, intentId, outcome, now);
  }
}
