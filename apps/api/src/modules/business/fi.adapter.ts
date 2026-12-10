import { fiCommandCenter, type fiActionCenter, type fiDetectors, type fiMetrics } from "@kiorex/engines";
import { localDay, periodRange } from "../../common/business-time";
import { D } from "../../common/db";
import type { PrismaService } from "../../prisma/prisma.service";
import type { FinanceService } from "./finance.service";
import type { AuthUser } from "../../auth/auth.types";

/**
 * Lab's side of the shared Financial Intelligence contract (@kiorex/engines): read-only, tenant and branch scoped. Money in integer minor units.
 * A source is "complete" only when every record of that kind is answered with an amount; otherwise it is partial or omitted, never zero.
 * Record ids only: no patient names or clinical content.
 *
 * Currency comes from the originating record (the invoice for its payments and refunds). Costs and expenses carry none: they are in the
 * organisation's one currency. A requested reporting currency never relabels an amount. Days are the organisation's local days.
 * Every record of the period is read, page by page inside one snapshot; there is no row limit.
 */
export interface FiOrg { currency: string; timeZone: string }
const PAGE = 2000;
const SNAPSHOT = { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 120_000 } as const;
type PageArgs = { take: number; orderBy: { id: "asc" }; cursor?: { id: string }; skip?: number };
async function all<T extends { id: string }>(page: (a: PageArgs) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let after: string | undefined; ; after = out[out.length - 1]!.id) {
    const rows = await page({ take: PAGE, orderBy: { id: "asc" }, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    for (const r of rows) out.push(r);
    if (rows.length < PAGE) return out;
  }
}
const chunks = <T>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / PAGE) }, (_, i) => xs.slice(i * PAGE, (i + 1) * PAGE));
const minor = (v: unknown) => (v == null ? 0 : Math.round(D(v as never) * 100));
const calendarDay = (d: Date) => d.toISOString().slice(0, 10);

export function labFiAdapter(prisma: PrismaService, finance: FinanceService, user: AuthUser, actions: () => Promise<fiActionCenter.ActionItem[]>, org: FiOrg): fiCommandCenter.FiAdapter {
  const branch = (s: fiMetrics.FiScope): { labId?: string } => (s.branchRef ? { labId: s.branchRef } : {});
  const range = (s: fiMetrics.FiScope) => periodRange(s.from, s.to, org.timeZone);
  const day = (d: Date) => localDay(d, org.timeZone);
  const dates = (s: fiMetrics.FiScope) => ({ gte: new Date(`${s.from}T00:00:00.000Z`), lte: new Date(`${s.to}T00:00:00.000Z`) });

  return {
    product: "lab",
    async facts(s) {
      return prisma.$transaction(async (db) => {
        const orgId = s.orgRef, createdAt = range(s), lab = branch(s);
        const invoices = await all((a) => db.invoice.findMany({ where: { orgId, status: { notIn: ["VOID", "DRAFT"] }, issuedAt: createdAt, ...lab }, ...a }));
        const payments = await all((a) => db.payment.findMany({ where: { orgId, status: { in: ["SUCCEEDED", "REFUNDED"] }, createdAt, ...lab }, include: { invoice: { select: { currency: true } } }, ...a }));
        const refunds = await all((a) => db.refund.findMany({ where: { orgId, createdAt, ...lab }, ...a }));
        const movements = await all((a) => db.stockMovement.findMany({ where: { orgId, type: "CONSUMPTION", createdAt, ...lab }, ...a }));
        const sendOuts = await all((a) => db.sendOutCost.findMany({ where: { orgId, recordedAt: createdAt, ...(s.branchRef ? { orderItem: { order: { labId: s.branchRef } } } : {}) }, include: { orderItem: { select: { order: { select: { labId: true } } } } }, ...a }));
        const expenses = await all((a) => db.expense.findMany({ where: { orgId, voidedAt: null, date: dates(s), ...lab }, ...a }));
        const refundCurrency = new Map<string, string>();
        for (const ids of chunks([...new Set(refunds.map((r) => r.invoiceId))])) {
          for (const i of await db.invoice.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, currency: true } })) refundCurrency.set(i.id, i.currency);
        }

        const facts: fiMetrics.FiFact[] = [];
        // how many records of each kind exist, and how many of them are outside the reporting currency or have none
        const seen = new Map<fiMetrics.FactKind, { total: number; excluded: number }>();
        const add = (kind: fiMetrics.FactKind, amountMinor: number, currency: string | undefined, occurredOn: string, sourceType: string, sourceId: string, branchRef?: string, account?: string) => {
          if (!(amountMinor > 0)) return;
          const n = seen.get(kind) ?? { total: 0, excluded: 0 };
          seen.set(kind, n);
          n.total++;
          if (currency !== s.currency) n.excluded++;
          // a record with no currency is never given one
          if (!currency) return;
          facts.push({ kind, amountMinor, currency, orgRef: orgId, ...(branchRef ? { branchRef } : {}), occurredOn, sourceType, sourceId, ...(account ? { account } : {}) });
        };
        for (const i of invoices) {
          add("REVENUE_BOOKED", minor(i.subtotal) + minor(i.discountTotal), i.currency, day(i.issuedAt!), "invoice", i.id, i.labId);
          add("DISCOUNT", minor(i.discountTotal), i.currency, day(i.issuedAt!), "invoice", i.id, i.labId);
        }
        for (const p of payments) add("PAYMENT_COLLECTED", minor(p.amount), p.invoice.currency, day(p.createdAt), "payment", p.id, p.labId);
        for (const r of refunds) add("REFUND", minor(r.amount), refundCurrency.get(r.invoiceId), day(r.createdAt), "refund", r.id, r.labId);
        let known = 0;
        for (const m of movements) {
          const qty = D(m.qty) !== 0 ? -D(m.qty) : D(m.shortfall);
          const unit = m.unitCost == null ? 0 : D(m.unitCost);
          if (unit > 0) { known++; add("DIRECT_COST", Math.round(qty * unit * 100), org.currency, day(m.createdAt), "stock_movement", m.id, m.labId); }
        }
        for (const c of sendOuts) add("DIRECT_COST", minor(c.cost), org.currency, day(c.recordedAt), "send_out_cost", c.id, c.orderItem.order.labId);
        for (const e of expenses) add("OPERATING_EXPENSE", minor(e.amount), org.currency, calendarDay(e.date), "expense", e.id, e.labId);

        const asOf = new Date().toISOString();
        const full: fiMetrics.SourceCoverage = { status: "complete", asOf };
        // a test run with no consumption movement has no recorded reagent cost, so direct cost is then only partly known
        const run = await db.result.findMany({ where: { orgId, enteredAt: createdAt, source: { not: "CALCULATED" }, ...(s.branchRef ? { specimen: { labId: s.branchRef } } : {}) }, select: { orderItemId: true }, distinct: ["orderItemId"] });
        const consumed = new Set(movements.map((m) => m.refId).filter((x) => x?.startsWith("item:")).map((x) => x!.slice(5)));
        const unrecorded = run.filter((r) => !consumed.has(r.orderItemId)).length;
        // a test sent to another laboratory with no recorded charge is a cost not yet known
        const uncosted = await db.orderItem.count({ where: { createdAt, test: { sendOut: true }, sendOutCost: null, order: { orgId, status: { not: "CANCELLED" }, ...(s.branchRef ? { labId: s.branchRef } : {}) } } });
        const lines = movements.length + unrecorded + uncosted;
        const coverage: fiMetrics.Coverage = {
          REVENUE_BOOKED: full, DISCOUNT: full, PAYMENT_COLLECTED: full, REFUND: full,
          DIRECT_COST: lines === known ? full : { status: "partial", asOf, knownBps: lines ? Math.floor((known / lines) * 10_000) : 0 },
          // Lab records the expenses people enter; it cannot know that all of them were entered
          OPERATING_EXPENSE: { status: "partial", asOf },
        };
        // open items are a snapshot of now: they cannot be restated for a past date
        const today = day(new Date());
        if (s.to >= today) {
          const aging = await finance.aging(user, {}, db);
          const mine = new Map<string, { id: string; labId: string; currency: string }>();
          for (const ids of chunks([...new Set(aging.invoices.map((r) => r.invoiceId))])) {
            for (const i of await db.invoice.findMany({ where: { orgId, id: { in: ids }, ...lab }, select: { id: true, labId: true, currency: true } })) mine.set(i.id, i);
          }
          // one fact per invoice and side (patient or payer): both can be open on the same invoice
          for (const r of aging.invoices) {
            const i = mine.get(r.invoiceId);
            if (i) add("RECEIVABLE_OPEN", Math.round(r.outstanding * 100), i.currency, s.to, r.kind === "PAYER" ? "invoice_payer_share" : "invoice", i.id, i.labId, r.kind);
          }
          coverage.RECEIVABLE_OPEN = full;
        }
        // a total that leaves records out is never offered as complete
        for (const [kind, n] of seen) {
          const c = coverage[kind];
          if (!c || !n.excluded) continue;
          const kept = Math.floor(((n.total - n.excluded) / n.total) * (c.status === "complete" ? 10_000 : (c.knownBps ?? 0)));
          coverage[kind] = { status: "partial", asOf, knownBps: kept };
        }
        return { facts, coverage };
      }, SNAPSHOT);
    },

    async detectorInput(s): Promise<fiDetectors.DetectorInput> {
      return prisma.$transaction(async (db) => {
        const orgId = s.orgRef, createdAt = range(s), lab = branch(s);
        // account orders are billed on consolidated statements that do not name the order, so they cannot be judged here
        const items = await all((a) => db.orderItem.findMany({ where: { status: "RELEASED", createdAt, order: { orgId, b2bAccountId: null, ...lab } }, select: { id: true, price: true, createdAt: true, test: { select: { code: true } }, order: { select: { labId: true, invoices: { where: { status: { not: "VOID" } }, select: { id: true } } } } }, ...a }));
        const refunds = await all((a) => db.refund.findMany({ where: { orgId, createdAt, ...lab }, ...a }));
        const adjustments = await all((a) => db.stockMovement.findMany({ where: { orgId, type: { in: ["ADJUSTMENT", "COUNT_VARIANCE", "DISPOSAL"] }, createdAt, ...lab }, ...a }));
        const paid = new Map<string, { amount: number; currency: string }>();
        for (const ids of chunks([...new Set(refunds.map((r) => r.paymentId))])) {
          for (const p of await db.payment.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, amount: true, invoice: { select: { currency: true } } } })) paid.set(p.id, { amount: minor(p.amount), currency: p.invoice.currency });
        }
        // a claim waiting on the payer is late 30 days after it was sent (the same default as the work queues); a draft has no recorded deadline
        // claims carry no branch: for one branch they are reported as not checked rather than as nothing found
        const claims = lab.labId ? null : await all((a) => db.insuranceClaim.findMany({ where: { orgId, currency: s.currency, status: { not: "CANCELLED" } }, ...a }));
        return {
          ...(claims ? { claims: claims.map((c) => {
            const sent = (c.data as { history?: { status: string; at: string }[] }).history?.find((h) => h.status === "SUBMITTED")?.at;
            const state = c.status === "PAID" || c.status === "REJECTED" || c.status === "DRAFT" ? c.status : ("SUBMITTED" as const);
            return { ref: { sourceType: "insurance_claim", sourceId: c.claimId }, amountMinor: Math.max(0, (c.approvedMinor ?? c.totalMinor) - (c.paidMinor ?? 0)), state: state as "DRAFT" | "SUBMITTED" | "PAID" | "REJECTED",
              ...(state === "SUBMITTED" && sent ? { expectedPaymentBy: day(new Date(Date.parse(sent) + 30 * 86_400_000)) } : {}) };
          }) } : {}),
          performedServices: items.map((i) => ({ ref: { sourceType: "order_item", sourceId: i.id }, branchRef: i.order.labId, serviceCode: i.test.code, performedOn: day(i.createdAt), ...(i.order.invoices[0] ? { invoiceRef: i.order.invoices[0].id } : {}), expectedPriceMinor: minor(i.price) })),
          // the engine prices a finding in the scope currency, so another currency's refunds are not handed to it
          refunds: refunds.filter((r) => (paid.get(r.paymentId)?.currency ?? s.currency) === s.currency).map((r) => ({ ref: { sourceType: "refund", sourceId: r.id }, branchRef: r.labId, paymentId: r.paymentId, amountMinor: minor(r.amount), paymentAmountMinor: paid.get(r.paymentId)?.amount ?? 0 })),
          inventoryAdjustments: adjustments.filter((m) => D(m.qty) < 0).map((m) => ({ ref: { sourceType: "stock_movement", sourceId: m.id }, branchRef: m.labId, itemRef: m.itemId, quantity: D(m.qty), reason: m.memo ?? m.type, unitCostMinor: m.unitCost == null || D(m.unitCost) <= 0 || org.currency !== s.currency ? null : Math.round(D(m.unitCost) * 100) })),
        };
      }, SNAPSHOT);
    },

    actions: () => actions(),
  };
}
