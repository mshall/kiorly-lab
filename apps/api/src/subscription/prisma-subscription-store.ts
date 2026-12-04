import { toDecimal, toMinor, type BillingInterval, type InvoiceRow, type InvoiceWhere, type PlanPrice, type StoreTx, type SubscriptionRow, type SubscriptionStore, type SubscriptionWhere } from "@kiorly/commerce-kernel";
import type { Edition, Prisma, SubscriptionInvoice } from "../generated/prisma/client";
import type { AuditService } from "../audit/audit.service";
import type { PrismaService } from "../prisma/prisma.service";

type Db = PrismaService | Prisma.TransactionClient;
const money = (d: { toFixed(n: number): string }, currency: string) => toMinor(d.toFixed(2), currency);

/** One Prisma Decimal (2 dp) column value from minor units. */
const dec = (minor: number, currency: string) => toDecimal(minor, currency);

/**
 * @kiorly/commerce-kernel SubscriptionStore over the Lab's SUB-01 tables (tenant, orgSubscription, subscriptionInvoice, subscriptionEvent, subscriptionNotice,
 * planPrice). One Prisma interactive transaction per `transaction(fn)`. Conditional writes are `updateMany` / `deleteMany` with the kernel's conditions and
 * return the matched count. Inserts that may collide (subscription, invoice per period, notice per dedupe key) use ON CONFLICT DO NOTHING
 * (`createMany skipDuplicates`): a unique violation inside a Postgres transaction would abort it. Money columns are Decimal(14,2), converted to and from
 * minor units with the kernel's ISO 4217 exponent. Every subscription event also writes the Lab audit row in the same transaction.
 */
export class PrismaSubscriptionStore implements SubscriptionStore {
  private readonly direct: StoreTx;
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) { this.direct = this.view(prisma); }

  transaction<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T> { return this.prisma.$transaction((tx) => fn(this.view(tx))); }

  async subscriptions(scope: { orgIds?: readonly string[]; limit?: number } = {}): Promise<SubscriptionRow[]> {
    const rows = await this.prisma.orgSubscription.findMany({ ...(scope.orgIds ? { where: { orgId: { in: [...scope.orgIds] } } } : {}), take: scope.limit ?? 1000, orderBy: { createdAt: "asc" } });
    return rows.map(subRow);
  }

  private view(db: Db): StoreTx {
    return {
      org: async (orgId) => { const t = await db.tenant.findUnique({ where: { id: orgId }, select: { id: true, edition: true, marketCode: true } }); return t ? { orgId: t.id, edition: t.edition, marketCode: t.marketCode } : null; },
      subscription: async (orgId) => { const s = await db.orgSubscription.findUnique({ where: { orgId } }); return s ? subRow(s) : null; },
      createSubscription: async (row) => {
        await db.orgSubscription.createMany({ data: [subData(row) as Prisma.OrgSubscriptionCreateManyInput], skipDuplicates: true });
        return subRow(await db.orgSubscription.findUniqueOrThrow({ where: { orgId: row.orgId } }));
      },
      updateSubscription: async (orgId, patch, where) => (await db.orgSubscription.updateMany({ where: subWhere(orgId, where), data: subData(patch) })).count,
      setEditionIf: async (orgId, expected, next) => (await db.tenant.updateMany({ where: { id: orgId, edition: expected as Edition }, data: { edition: next as Edition } })).count,
      createInvoice: async (row) => {
        const r = await db.subscriptionInvoice.createMany({ data: [{ id: row.id, orgId: row.orgId, number: row.number, periodKey: row.periodKey, periodStart: row.periodStart, periodEnd: row.periodEnd, edition: row.edition as Edition, currency: row.currency, subtotal: dec(row.subtotalMinor, row.currency), tax: dec(row.taxMinor, row.currency), total: dec(row.totalMinor, row.currency), status: row.status, attempts: row.attempts, providerRef: row.providerRef, issuedAt: row.issuedAt, paidAt: row.paidAt }], skipDuplicates: true });
        return r.count === 1 ? "CREATED" : "DUPLICATE";
      },
      invoice: async (id) => { const i = await db.subscriptionInvoice.findUnique({ where: { id } }); return i ? invRow(i) : null; },
      latestIssuedInvoice: async (orgId) => { const i = await db.subscriptionInvoice.findFirst({ where: { orgId, status: "ISSUED" }, orderBy: { issuedAt: "desc" } }); return i ? invRow(i) : null; },
      updateInvoice: async (id, patch, where) => {
        const cur = patch.subtotalMinor !== undefined || patch.taxMinor !== undefined || patch.totalMinor !== undefined ? (await db.subscriptionInvoice.findUnique({ where: { id }, select: { currency: true } }))?.currency : undefined;
        return (await db.subscriptionInvoice.updateMany({ where: invWhere(id, where), data: invData(patch, cur) })).count;
      },
      deleteInvoice: async (id, where) => (await db.subscriptionInvoice.deleteMany({ where: invWhere(id, where) })).count,
      addEvent: async (e) => {
        await db.subscriptionEvent.create({ data: { orgId: e.orgId, type: e.type, fromJson: (e.from ?? undefined) as Prisma.InputJsonValue | undefined, toJson: e.to as Prisma.InputJsonValue, actorId: e.actorId, at: e.at } });
        await this.audit.record({ orgId: e.orgId, actorId: e.actorId, action: `subscription.${e.type}`, entityType: "OrgSubscription", entityId: e.orgId, meta: { type: e.type } }, db as never);
      },
      addNotice: async (n) => {
        const r = await db.subscriptionNotice.createMany({ data: [{ orgId: n.orgId, kind: n.kind, payload: n.payload as Prisma.InputJsonValue, dedupeKey: n.dedupeKey, notBefore: n.notBefore, createdAt: n.createdAt }], skipDuplicates: true });
        return r.count === 1 ? "CREATED" : "DUPLICATE";
      },
      noticeKeys: async (orgId, prefix) => (await db.subscriptionNotice.findMany({ where: { orgId, dedupeKey: { startsWith: prefix } }, select: { dedupeKey: true } })).map((n) => n.dedupeKey),
      planPrice: async (edition, marketCode, interval, at): Promise<PlanPrice | null> => {
        const p = await db.planPrice.findFirst({ where: { edition: edition as Edition, marketCode, interval, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] }, orderBy: [{ validFrom: "desc" }, { priceVersion: "desc" }] });
        return p ? { edition: p.edition, marketCode: p.marketCode, interval: p.interval as BillingInterval, amountMinor: money(p.amount, p.currency), currency: p.currency, validFrom: p.validFrom, validTo: p.validTo } : null;
      },
    };
  }

  // the direct (non-transactional) half of the port
  org(orgId: string) { return this.direct.org(orgId); }
  subscription(orgId: string) { return this.direct.subscription(orgId); }
  createSubscription(row: SubscriptionRow) { return this.direct.createSubscription(row); }
  updateSubscription(orgId: string, patch: Partial<SubscriptionRow>, where?: SubscriptionWhere) { return this.direct.updateSubscription(orgId, patch, where); }
  setEditionIf(orgId: string, expected: string, next: string) { return this.direct.setEditionIf(orgId, expected, next); }
  createInvoice(row: InvoiceRow) { return this.direct.createInvoice(row); }
  invoice(id: string) { return this.direct.invoice(id); }
  latestIssuedInvoice(orgId: string) { return this.direct.latestIssuedInvoice(orgId); }
  updateInvoice(id: string, patch: Partial<InvoiceRow>, where?: InvoiceWhere) { return this.direct.updateInvoice(id, patch, where); }
  deleteInvoice(id: string, where: InvoiceWhere) { return this.direct.deleteInvoice(id, where); }
  addEvent(e: Parameters<StoreTx["addEvent"]>[0]) { return this.direct.addEvent(e); }
  addNotice(n: Parameters<StoreTx["addNotice"]>[0]) { return this.direct.addNotice(n); }
  noticeKeys(orgId: string, prefix: string) { return this.direct.noticeKeys(orgId, prefix); }
  planPrice(edition: string, marketCode: string, interval: BillingInterval, at: Date) { return this.direct.planPrice(edition, marketCode, interval, at); }
}

type SubRecord = Awaited<ReturnType<PrismaService["orgSubscription"]["findUniqueOrThrow"]>>;
function subRow(s: SubRecord): SubscriptionRow {
  return {
    orgId: s.orgId, status: s.status as SubscriptionRow["status"], interval: s.interval as BillingInterval, autoRenew: s.autoRenew, autoRenewForced: (s.autoRenewForced as "ON" | "OFF" | null) ?? null,
    autoRenewChangedAt: s.autoRenewChangedAt, autoRenewChangedBy: s.autoRenewChangedBy, currentPeriodStart: s.currentPeriodStart, currentPeriodEnd: s.currentPeriodEnd,
    paymentTokenRef: s.paymentTokenRef, paymentBrand: s.paymentBrand, paymentLast4: s.paymentLast4, paymentExpMonth: s.paymentExpMonth, paymentExpYear: s.paymentExpYear,
    failedAttempts: s.failedAttempts, firstFailedAt: s.firstFailedAt, nextRetryAt: s.nextRetryAt, previousEdition: s.previousEdition, downgradedToLiteAt: s.downgradedToLiteAt,
    downgradeReason: s.downgradeReason, liteReadOnlyGraceUntil: s.liteReadOnlyGraceUntil,
  };
}
/** A kernel patch (or whole row) as orgSubscription columns; undefined fields are left out. */
function subData(p: Partial<SubscriptionRow>): Prisma.OrgSubscriptionUpdateManyMutationInput & { orgId?: string } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) if (v !== undefined) out[k] = v;
  if (p.previousEdition !== undefined) out.previousEdition = p.previousEdition as Edition | null;
  return out as Prisma.OrgSubscriptionUpdateManyMutationInput & { orgId?: string };
}
function subWhere(orgId: string, w: SubscriptionWhere = {}): Prisma.OrgSubscriptionWhereInput {
  const end = w.currentPeriodEnd !== undefined ? { equals: w.currentPeriodEnd } : w.currentPeriodEndLte !== undefined ? { lte: w.currentPeriodEndLte } : undefined;
  if (w.currentPeriodEnd !== undefined && w.currentPeriodEndLte !== undefined) return { orgId, AND: [{ currentPeriodEnd: w.currentPeriodEnd }, { currentPeriodEnd: { lte: w.currentPeriodEndLte } }], ...(w.status ? { status: w.status } : {}) };
  return { orgId, ...(end ? { currentPeriodEnd: end } : {}), ...(w.status ? { status: w.status } : {}) };
}
function invRow(i: SubscriptionInvoice): InvoiceRow {
  return {
    id: i.id, orgId: i.orgId, number: i.number, periodKey: i.periodKey, periodStart: i.periodStart, periodEnd: i.periodEnd, edition: i.edition, currency: i.currency,
    subtotalMinor: money(i.subtotal, i.currency), taxMinor: money(i.tax, i.currency), totalMinor: money(i.total, i.currency), status: i.status as InvoiceRow["status"],
    attempts: i.attempts, providerRef: i.providerRef, issuedAt: i.issuedAt, paidAt: i.paidAt,
  };
}
function invData(p: Partial<InvoiceRow>, currency?: string): Prisma.SubscriptionInvoiceUpdateManyMutationInput {
  const out: Prisma.SubscriptionInvoiceUpdateManyMutationInput = {};
  if (p.status !== undefined) out.status = p.status;
  if (p.attempts !== undefined) out.attempts = p.attempts;
  if (p.providerRef !== undefined) out.providerRef = p.providerRef;
  if (p.paidAt !== undefined) out.paidAt = p.paidAt;
  if (currency) {
    if (p.subtotalMinor !== undefined) out.subtotal = dec(p.subtotalMinor, currency);
    if (p.taxMinor !== undefined) out.tax = dec(p.taxMinor, currency);
    if (p.totalMinor !== undefined) out.total = dec(p.totalMinor, currency);
  }
  return out;
}
function invWhere(id: string, w: InvoiceWhere = {}): Prisma.SubscriptionInvoiceWhereInput {
  return { id, ...(w.status !== undefined ? { status: w.status } : {}), ...(w.attempts !== undefined ? { attempts: w.attempts } : {}) };
}
