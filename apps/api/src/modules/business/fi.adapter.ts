import { fiCommandCenter, type fiActionCenter, type fiDetectors, type fiMetrics } from "@kiorex/engines";
import { D } from "../../common/db";
import type { PrismaService } from "../../prisma/prisma.service";
import type { FinanceService } from "./finance.service";
import type { AuthUser } from "../../auth/auth.types";

/**
 * Lab's side of the shared Financial Intelligence contract (@kiorex/engines): read-only, tenant and branch scoped. Money in integer minor units.
 * A source is "complete" only when every record of that kind is answered with an amount; otherwise it is partial or omitted, never zero.
 * Record ids only: no patient names or clinical content.
 */
const MAX = 5000;
const minor = (v: unknown) => (v == null ? 0 : Math.round(D(v as never) * 100));
const day = (d: Date) => d.toISOString().slice(0, 10);

export function labFiAdapter(prisma: PrismaService, finance: FinanceService, user: AuthUser, actions: () => Promise<fiActionCenter.ActionItem[]>): fiCommandCenter.FiAdapter {
  const branch = (s: fiMetrics.FiScope): { labId?: string } => (s.branchRef ? { labId: s.branchRef } : {});
  const range = (s: fiMetrics.FiScope) => ({ gte: new Date(`${s.from}T00:00:00.000Z`), lte: new Date(`${s.to}T23:59:59.999Z`) });

  return {
    product: "lab",
    async facts(s) {
      const orgId = s.orgRef, createdAt = range(s), lab = branch(s);
      const [invoices, payments, refunds, movements, sendOuts, expenses] = await Promise.all([
        prisma.invoice.findMany({ where: { orgId, status: { notIn: ["VOID", "DRAFT"] }, issuedAt: createdAt, ...lab }, take: MAX + 1 }),
        prisma.payment.findMany({ where: { orgId, status: { in: ["SUCCEEDED", "REFUNDED"] }, createdAt, ...lab }, take: MAX + 1 }),
        prisma.refund.findMany({ where: { orgId, createdAt, ...lab }, take: MAX + 1 }),
        prisma.stockMovement.findMany({ where: { orgId, type: "CONSUMPTION", createdAt, ...lab }, take: MAX + 1 }),
        prisma.sendOutCost.findMany({ where: { orgId, recordedAt: createdAt, ...(s.branchRef ? { orderItem: { order: { labId: s.branchRef } } } : {}) }, take: MAX + 1 }),
        prisma.expense.findMany({ where: { orgId, voidedAt: null, date: createdAt, ...lab }, take: MAX + 1 }),
      ]);
      const facts: fiMetrics.FiFact[] = [];
      const add = (kind: fiMetrics.FactKind, amountMinor: number, currency: string, on: Date, sourceType: string, sourceId: string, branchRef?: string) => {
        if (amountMinor > 0) facts.push({ kind, amountMinor, currency, orgRef: orgId, ...(branchRef ? { branchRef } : {}), occurredOn: day(on), sourceType, sourceId });
      };
      for (const i of invoices) {
        add("REVENUE_BOOKED", minor(i.subtotal) + minor(i.discountTotal), i.currency, i.issuedAt!, "invoice", i.id, i.labId);
        add("DISCOUNT", minor(i.discountTotal), i.currency, i.issuedAt!, "invoice", i.id, i.labId);
      }
      for (const p of payments) add("PAYMENT_COLLECTED", minor(p.amount), s.currency, p.createdAt, "payment", p.id, p.labId);
      for (const r of refunds) add("REFUND", minor(r.amount), s.currency, r.createdAt, "refund", r.id, r.labId);
      let known = 0;
      for (const m of movements) {
        const qty = D(m.qty) !== 0 ? -D(m.qty) : D(m.shortfall);
        const unit = m.unitCost == null ? 0 : D(m.unitCost);
        if (unit > 0) { known++; add("DIRECT_COST", Math.round(qty * unit * 100), s.currency, m.createdAt, "stock_movement", m.id, m.labId); }
      }
      for (const c of sendOuts) add("DIRECT_COST", minor(c.cost), s.currency, c.recordedAt, "send_out_cost", c.id, s.branchRef);
      for (const e of expenses) add("OPERATING_EXPENSE", minor(e.amount), s.currency, e.date, "expense", e.id, e.labId);

      const asOf = new Date().toISOString();
      const full = (rows: unknown[]): fiMetrics.SourceCoverage => ({ status: rows.length > MAX ? "partial" : "complete", asOf });
      // a test run with no consumption movement has no recorded reagent cost, so direct cost is then only partly known
      const run = await prisma.result.findMany({ where: { orgId, enteredAt: createdAt, source: { not: "CALCULATED" }, ...(s.branchRef ? { specimen: { labId: s.branchRef } } : {}) }, select: { orderItemId: true }, distinct: ["orderItemId"], take: MAX + 1 });
      const consumed = new Set(movements.map((m) => m.refId).filter((x) => x?.startsWith("item:")).map((x) => x!.slice(5)));
      const unrecorded = run.filter((r) => !consumed.has(r.orderItemId)).length;
      const lines = movements.length + unrecorded;
      const coverage: fiMetrics.Coverage = {
        REVENUE_BOOKED: full(invoices), DISCOUNT: full(invoices), PAYMENT_COLLECTED: full(payments), REFUND: full(refunds),
        DIRECT_COST: lines === known && movements.length <= MAX ? { status: "complete", asOf } : { status: "partial", asOf, knownBps: lines ? Math.floor((known / lines) * 10_000) : 0 },
        // Lab records the expenses people enter; it cannot know that all of them were entered
        OPERATING_EXPENSE: { status: "partial", asOf },
      };
      // open items are a snapshot of now: they cannot be restated for a past date
      const today = asOf.slice(0, 10);
      if (s.to >= today) {
        const aging = await finance.aging(user, {});
        const mine = new Map((await prisma.invoice.findMany({ where: { orgId, id: { in: aging.invoices.map((r) => r.invoiceId) }, ...lab }, select: { id: true, labId: true, currency: true } })).map((i) => [i.id, i]));
        for (const r of aging.invoices) {
          const i = mine.get(r.invoiceId), amount = Math.round(r.outstanding * 100);
          if (i && amount > 0) facts.push({ kind: "RECEIVABLE_OPEN", amountMinor: amount, currency: i.currency, orgRef: orgId, branchRef: i.labId, occurredOn: s.to, sourceType: "invoice", sourceId: i.id, account: r.kind });
        }
        coverage.RECEIVABLE_OPEN = { status: "complete", asOf };
      }
      return { facts, coverage };
    },

    async detectorInput(s): Promise<fiDetectors.DetectorInput> {
      const orgId = s.orgRef, createdAt = range(s), lab = branch(s);
      const [items, refunds, adjustments] = await Promise.all([
        // account orders are billed on consolidated statements that do not name the order, so they cannot be judged here
        prisma.orderItem.findMany({ where: { status: "RELEASED", createdAt, order: { orgId, b2bAccountId: null, ...lab } }, select: { id: true, price: true, createdAt: true, test: { select: { code: true } }, order: { select: { labId: true, invoices: { where: { status: { not: "VOID" } }, select: { id: true } } } } }, take: MAX }),
        prisma.refund.findMany({ where: { orgId, createdAt, ...lab }, take: MAX }),
        prisma.stockMovement.findMany({ where: { orgId, type: { in: ["ADJUSTMENT", "COUNT_VARIANCE", "DISPOSAL"] }, createdAt, ...lab }, take: MAX }),
      ]);
      const paid = new Map((await prisma.payment.findMany({ where: { orgId, id: { in: refunds.map((r) => r.paymentId) } }, select: { id: true, amount: true } })).map((p) => [p.id, minor(p.amount)]));
      return {
        performedServices: items.map((i) => ({ ref: { sourceType: "order_item", sourceId: i.id }, branchRef: i.order.labId, serviceCode: i.test.code, performedOn: day(i.createdAt), ...(i.order.invoices[0] ? { invoiceRef: i.order.invoices[0].id } : {}), expectedPriceMinor: minor(i.price) })),
        refunds: refunds.map((r) => ({ ref: { sourceType: "refund", sourceId: r.id }, branchRef: r.labId, paymentId: r.paymentId, amountMinor: minor(r.amount), paymentAmountMinor: paid.get(r.paymentId) ?? 0 })),
        inventoryAdjustments: adjustments.filter((m) => D(m.qty) < 0).map((m) => ({ ref: { sourceType: "stock_movement", sourceId: m.id }, branchRef: m.labId, itemRef: m.itemId, quantity: D(m.qty), reason: m.memo ?? m.type, unitCostMinor: m.unitCost == null || D(m.unitCost) <= 0 ? null : Math.round(D(m.unitCost) * 100) })),
      };
    },

    actions: () => actions(),
  };
}
