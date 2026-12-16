import { localDay, marketTimeZone, periodRange } from "../../common/business-time";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { applyLayout, toLayout } from "./layout";
import type { AuthUser } from "../../auth/auth.types";
import { D } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { FinanceService } from "./finance.service";
import { classifyTat } from "./tat";

/**
 * Financial Intelligence and Command Center read models (V4.2). Read only, computed from the ledger tables on request.
 * Every metric says what it is: formula, basis, currency, period, source table, freshness (newest source row), ACTUAL / ESTIMATED / UNKNOWN, how much of the
 * input is known, and where to drill down. A missing input makes the value unknown (null), never zero. Money is in integer minor units.
 */
export type Basis = "invoice" | "cash" | "open_items" | "estimate" | "operational";
export interface Metric {
  id: string;
  value: number | null;
  unit: "money_minor" | "count" | "minutes" | "percent_bps";
  currency: string | null;
  basis: Basis;
  kind: "ACTUAL" | "ESTIMATED" | "UNKNOWN";
  formula: string;
  source: string;
  period: { from: string; to: string } | { asOf: string };
  freshness: string | null;
  coverage: { known: number; total: number };
  /** The part that is known when the whole is not. Never to be shown as the value. */
  knownPartMinor?: number;
}
export const DRILLDOWNS = ["revenue.booked", "cash.collected", "receivables.open", "cost.reagents", "cost.sendout", "cost.per_test", "instrument.activity", "turnaround"] as const;
export type DrillId = (typeof DRILLDOWNS)[number];

const minor = (v: unknown) => (v == null ? 0 : Math.round(D(v as never) * 100));
const newest = (xs: (Date | null | undefined)[]) => { const t = Math.max(0, ...xs.map((x) => x?.getTime() ?? 0)); return t ? new Date(t).toISOString() : null; };
const MAX_ROWS = 5000;

/** Delegated default: a gateway polls continuously, so a quarter of an hour of silence is worth a look. */
const GATEWAY_SILENT_MS = 15 * 60_000;

@Injectable()
export class IntelligenceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(FinanceService) private readonly finance: FinanceService) {}

  /** A period is a run of the organisation's LOCAL calendar days (its market zone, Africa/Cairo for EG), like the rest of the business reports; UTC only when the market has no single zone. */
  private period(from?: string, to?: string, zone = "UTC") {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const t = to ?? localDay(new Date(), zone);
    const f = from ?? new Date(Date.parse(`${t}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    if (!day.test(f) || !day.test(t) || f > t || Number.isNaN(Date.parse(f)) || Number.isNaN(Date.parse(t))) throw new BadRequestException({ code: "PERIOD_INVALID" });
    const r = periodRange(f, t, zone);
    return { from: f, to: t, gte: r.gte, lte: new Date(r.lt.getTime() - 1) };
  }

  /** A person limited to some branches only ever sees those; asking for another one is refused, not widened. */
  private labs(u: AuthUser, labId?: string): { labId?: string | { in: string[] } } {
    if (labId) {
      if (u.labIds.length && !u.labIds.includes(labId)) throw new BadRequestException({ code: "LAB_NOT_ALLOWED" });
      return { labId };
    }
    return u.labIds.length ? { labId: { in: u.labIds } } : {};
  }

  private async load(u: AuthUser, q: { from?: string; to?: string; labId?: string }) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    const p = this.period(q.from, q.to, marketTimeZone(tenant.marketCode ?? "") ?? "UTC"), lab = this.labs(u, q.labId), orgId = u.orgId, range = { gte: p.gte, lte: p.lte };
    const specimenLab = lab.labId ? { specimen: { labId: lab.labId } } : {};
    const orderLab = lab.labId ? { labId: lab.labId } : {};
    const [invoices, payments, sendOuts, movements, results, qcRuns, instruments, tests, items] = await Promise.all([
      this.prisma.invoice.findMany({ where: { orgId, status: { not: "VOID" }, issuedAt: range, ...lab }, take: MAX_ROWS, orderBy: { issuedAt: "desc" } }),
      this.prisma.payment.findMany({ where: { orgId, status: { in: ["SUCCEEDED", "REFUNDED"] }, createdAt: range, ...lab }, take: MAX_ROWS, orderBy: { createdAt: "desc" } }),
      this.prisma.sendOutCost.findMany({ where: { orgId, recordedAt: range }, take: MAX_ROWS, orderBy: { recordedAt: "desc" } }),
      this.prisma.stockMovement.findMany({ where: { orgId, type: "CONSUMPTION", createdAt: range, ...lab }, take: MAX_ROWS, orderBy: { createdAt: "desc" } }),
      this.prisma.result.findMany({ where: { orgId, enteredAt: range, source: { not: "CALCULATED" }, ...specimenLab }, select: { id: true, instrumentId: true, orderItemId: true, enteredAt: true }, take: MAX_ROWS, orderBy: { enteredAt: "desc" } }),
      this.prisma.qcRun.findMany({ where: { orgId, runAt: range, ...(lab.labId ? { instrument: { labId: lab.labId } } : {}) }, select: { instrumentId: true, status: true, runAt: true }, take: MAX_ROWS, orderBy: { runAt: "desc" } }),
      this.prisma.instrument.findMany({ where: { orgId, ...lab }, select: { id: true, name: true, kind: true, active: true } }),
      this.prisma.testDefinition.findMany({ where: { orgId }, select: { id: true, code: true, nameEn: true, nameAr: true, tatMinutes: true } }),
      this.prisma.orderItem.findMany({ where: { order: { orgId, createdAt: range, ...orderLab }, status: { not: "CANCELLED" } }, select: { id: true, testId: true, status: true, specimenId: true, order: { select: { orderNumber: true, createdAt: true } }, results: { select: { releasedAt: true } } }, take: MAX_ROWS, orderBy: { createdAt: "desc" } }),
    ]);
    // send-out costs carry no branch: keep those whose order item belongs to the chosen branches
    const sendOutScoped = lab.labId ? await this.prisma.orderItem.findMany({ where: { id: { in: sendOuts.map((s) => s.orderItemId) }, order: { orgId, labId: lab.labId } }, select: { id: true } }).then((x) => { const ok = new Set(x.map((i) => i.id)); return sendOuts.filter((s) => ok.has(s.orderItemId)); }) : sendOuts;
    return { p, currency: tenant.currency, invoices, payments, sendOuts: sendOutScoped, movements, results, qcRuns, instruments, tests, items };
  }

  /** Quantity actually used by a consumption movement (a shortfall movement has qty 0) and its cost; a missing or zero unit cost is UNKNOWN. */
  private movementCost(m: { qty: unknown; shortfall: unknown; unitCost: unknown }) {
    const qty = D(m.qty as never) !== 0 ? -D(m.qty as never) : D(m.shortfall as never);
    const unit = m.unitCost == null ? 0 : D(m.unitCost as never);
    return { qty, costMinor: unit > 0 ? Math.round(qty * unit * 100) : null };
  }

  /** Reagent cost per order item run, from consumption references "item:<id>" and "rerun:<id>". */
  private async perTest(data: Awaited<ReturnType<IntelligenceService["load"]>>) {
    const reruns = data.movements.filter((m) => m.refId?.startsWith("rerun:")).map((m) => m.refId!.slice(6));
    const rerunItems = reruns.length ? await this.prisma.rerunRequest.findMany({ where: { id: { in: reruns } }, select: { id: true, orderItemId: true } }) : [];
    const refs = data.movements.map((m) => m.refId?.startsWith("item:") ? m.refId.slice(5) : rerunItems.find((r) => `rerun:${r.id}` === m.refId)?.orderItemId);
    const ids = [...new Set([...refs.filter((x): x is string => !!x), ...data.results.map((r) => r.orderItemId)])];
    const items = await this.prisma.orderItem.findMany({ where: { id: { in: ids } }, select: { id: true, testId: true } });
    const testOf = new Map(items.map((i) => [i.id, i.testId]));
    const rows = new Map<string, { testId: string; runs: Set<string>; costed: Set<string>; unknown: Set<string>; costMinor: number }>();
    const row = (testId: string) => rows.get(testId) ?? rows.set(testId, { testId, runs: new Set(), costed: new Set(), unknown: new Set(), costMinor: 0 }).get(testId)!;
    for (const r of data.results) { const t = testOf.get(r.orderItemId); if (t) row(t).runs.add(r.orderItemId); }
    data.movements.forEach((m, i) => {
      const item = refs[i], t = item ? testOf.get(item) : undefined;
      if (!item || !t) return;
      const c = this.movementCost(m);
      row(t).runs.add(item);
      if (c.costMinor == null) row(t).unknown.add(item); else { row(t).costed.add(item); row(t).costMinor += c.costMinor; }
    });
    return [...rows.values()].map((r) => {
      const test = data.tests.find((t) => t.id === r.testId);
      const fullyCosted = [...r.runs].filter((x) => r.costed.has(x) && !r.unknown.has(x)).length;
      const complete = r.runs.size > 0 && fullyCosted === r.runs.size;
      return { testId: r.testId, code: test?.code ?? "?", nameEn: test?.nameEn ?? "?", nameAr: test?.nameAr ?? null, runs: r.runs.size, costedRuns: fullyCosted, reagentCostMinor: complete ? r.costMinor : null, costPerRunMinor: complete ? Math.round(r.costMinor / r.runs.size) : null, kind: complete ? "ACTUAL" : "UNKNOWN" };
    }).sort((a, b) => b.runs - a.runs);
  }

  private turnaroundRows(data: Awaited<ReturnType<IntelligenceService["load"]>>, collected: Map<string, Date | null>, now: Date) {
    return data.items.map((i) => {
      const test = data.tests.find((t) => t.id === i.testId);
      const released = i.results.map((r) => r.releasedAt?.getTime() ?? 0).filter(Boolean);
      const releasedAt = i.status === "RELEASED" && released.length ? new Date(Math.max(...released)) : null;
      const startedAt = (i.specimenId && collected.get(i.specimenId)) || i.order.createdAt;
      const t = classifyTat({ startedAt, targetMinutes: test?.tatMinutes ?? null, releasedAt, now });
      return { orderItemId: i.id, orderNumber: i.order.orderNumber, test: test?.code ?? "?", startedAt, releasedAt, elapsedMinutes: t.elapsedMinutes, targetMinutes: test?.tatMinutes ?? null, status: t.status };
    });
  }

  private async collectedAt(data: Awaited<ReturnType<IntelligenceService["load"]>>) {
    const ids = data.items.map((i) => i.specimenId).filter((x): x is string => !!x);
    return new Map((await this.prisma.specimen.findMany({ where: { id: { in: ids } }, select: { id: true, collectedAt: true } })).map((s) => [s.id, s.collectedAt]));
  }

  /**
   * Revenue less reagent cost by branch or payer, over the invoices issued in the period (V4.3 56). A group with any order item whose
   * reagent use is not recorded or not priced shows its revenue and no margin. Not profit: staff, equipment and overhead are not recorded.
   */
  async profitability(u: AuthUser, q: { by?: string; from?: string; to?: string; labId?: string }) {
    const by = q.by ?? "branch";
    if (by !== "branch" && by !== "payer" && by !== "package") throw new BadRequestException({ code: "GROUP_INVALID" });
    const data = await this.load(u, q), orgId = u.orgId;
    const orderIds = data.invoices.flatMap((i) => (i.orderId ? [i.orderId] : []));
    const items = await this.prisma.orderItem.findMany({ where: { orderId: { in: orderIds }, order: { orgId }, status: { not: "CANCELLED" } }, select: { id: true, orderId: true, price: true, packageCode: true } });
    const reruns = await this.prisma.rerunRequest.findMany({ where: { orderItemId: { in: items.map((i) => i.id) } }, select: { id: true, orderItemId: true } });
    const itemOfRef = new Map<string, string>([...items.map((i) => [`item:${i.id}`, i.id] as const), ...reruns.map((r) => [`rerun:${r.id}`, r.orderItemId] as const)]);
    const used = await this.prisma.stockMovement.findMany({ where: { orgId, type: "CONSUMPTION", refId: { in: [...itemOfRef.keys()] } } });
    const cost = new Map<string, number | null>();
    for (const m of used) {
      const item = itemOfRef.get(m.refId!)!, c = this.movementCost(m).costMinor, had = cost.get(item);
      cost.set(item, c == null || had === null ? null : (had ?? 0) + c);
    }
    const [labs, accounts, claims] = await Promise.all([
      this.prisma.lab.findMany({ where: { orgId }, select: { id: true, name: true } }),
      this.prisma.b2bAccount.findMany({ where: { orgId }, select: { id: true, name: true } }),
      this.prisma.insuranceClaim.findMany({ where: { orgId, invoiceId: { in: data.invoices.map((i) => i.id) }, status: { not: "CANCELLED" } }, select: { invoiceId: true, payerRef: true } }),
    ]);
    const groupOf = (i: (typeof data.invoices)[number]) => {
      if (by === "branch") return { key: i.labId, name: labs.find((l) => l.id === i.labId)?.name ?? i.labId };
      if (i.b2bAccountId) return { key: i.b2bAccountId, name: accounts.find((a) => a.id === i.b2bAccountId)?.name ?? "B2B" };
      const payer = claims.find((c) => c.invoiceId === i.id)?.payerRef;
      return payer ? { key: `insurer:${payer}`, name: payer } : { key: "self", name: "Self-pay" };
    };
    const rows = new Map<string, { key: string; name: string; invoices: number; revenueMinor: number; knownCostMinor: number; uncosted: number }>();
    if (by === "package") {
      // a package is judged on its own items' prices (before invoice discounts) against what those items used
      const names = new Map((await this.prisma.testPackage.findMany({ where: { orgId }, select: { code: true, nameEn: true } })).map((p) => [p.code, p.nameEn]));
      const seen = new Set<string>();
      for (const item of items) {
        if (!item.packageCode) continue;
        const row = rows.get(item.packageCode) ?? rows.set(item.packageCode, { key: item.packageCode, name: names.get(item.packageCode) ?? item.packageCode, invoices: 0, revenueMinor: 0, knownCostMinor: 0, uncosted: 0 }).get(item.packageCode)!;
        if (!seen.has(`${item.packageCode}:${item.orderId}`)) { seen.add(`${item.packageCode}:${item.orderId}`); row.invoices += 1; }
        row.revenueMinor += minor(item.price);
        const c = cost.get(item.id); if (c == null) row.uncosted += 1; else row.knownCostMinor += c;
      }
    } else for (const i of data.invoices) {
      const g = groupOf(i), row = rows.get(g.key) ?? rows.set(g.key, { ...g, invoices: 0, revenueMinor: 0, knownCostMinor: 0, uncosted: 0 }).get(g.key)!;
      row.invoices += 1; row.revenueMinor += minor(i.subtotal);
      // an invoice with no order has nothing to cost it against
      if (!i.orderId) row.uncosted += 1;
      for (const item of items.filter((x) => x.orderId === i.orderId)) { const c = cost.get(item.id); if (c == null) row.uncosted += 1; else row.knownCostMinor += c; }
    }
    return { by, from: data.p.from, to: data.p.to, currency: data.currency, basis: by === "package" ? "package item prices before invoice discounts, less recorded reagent cost" : "invoiced revenue before VAT, less recorded reagent cost", truncated: data.invoices.length >= MAX_ROWS,
      rows: [...rows.values()].map(({ knownCostMinor, uncosted, ...r }) => ({ ...r, reagentCostMinor: uncosted ? null : knownCostMinor, marginMinor: uncosted ? null : r.revenueMinor - knownCostMinor, uncostedItems: uncosted })).sort((a, b) => b.revenueMinor - a.revenueMinor) };
  }

  async summary(u: AuthUser, q: { from?: string; to?: string; labId?: string }, now = new Date()) {
    const data = await this.load(u, q);
    const period = { from: data.p.from, to: data.p.to };
    const money = (id: string, value: number | null, basis: Basis, formula: string, source: string, freshness: string | null, known: number, total: number, extra: Partial<Metric> = {}): Metric => ({ id, value, unit: "money_minor", currency: data.currency, basis, kind: value == null ? "UNKNOWN" : basis === "estimate" ? "ESTIMATED" : "ACTUAL", formula, source, period, freshness, coverage: { known, total }, ...extra });

    const revenue = data.invoices.reduce((a, i) => a + minor(i.subtotal), 0);
    const cash = data.payments.reduce((a, x) => a + minor(x.amount) - minor(x.refundedAmount), 0);
    const aging = await this.finance.aging(u, {});
    const labInvoices = q.labId || u.labIds.length ? new Set((await this.prisma.invoice.findMany({ where: { orgId: u.orgId, id: { in: aging.invoices.map((r) => r.invoiceId) }, ...this.labs(u, q.labId) }, select: { id: true } })).map((i) => i.id)) : null;
    const openRows = aging.invoices.filter((r) => !labInvoices || labInvoices.has(r.invoiceId));
    const open = openRows.reduce((a, r) => a + Math.round(r.outstanding * 100), 0);

    const costs = data.movements.map((m) => this.movementCost(m));
    const knownCost = costs.reduce((a, c) => a + (c.costMinor ?? 0), 0);
    const knownMovements = costs.filter((c) => c.costMinor != null).length;
    const itemsRun = new Set(data.results.map((r) => r.orderItemId));
    const itemsConsumed = new Set(data.movements.map((m) => m.refId).filter((x) => x?.startsWith("item:")).map((x) => x!.slice(5)));
    // a test run with no consumption movement has no recorded reagent cost: the total is then unknown, not smaller
    const unrecorded = [...itemsRun].filter((x) => !itemsConsumed.has(x)).length;
    const reagentComplete = knownMovements === costs.length && unrecorded === 0;
    const reagent = reagentComplete ? knownCost : null;
    const sendOut = data.sendOuts.reduce((a, s) => a + minor(s.cost), 0);
    const margin = reagent == null ? null : revenue - reagent - sendOut;
    const costTotal = costs.length + unrecorded;

    // repeat testing: reagent used by reruns; a rerun with no recorded consumption makes the total unknown
    const rerunMoves = data.movements.filter((m) => m.refId?.startsWith("rerun:"));
    const rerunsRun = await this.prisma.rerunRequest.findMany({ where: { orgId: u.orgId, newResultId: { in: data.results.map((r) => r.id) } }, select: { id: true } });
    const consumed = new Set(rerunMoves.map((m) => m.refId));
    const rerunCosts = rerunMoves.map((m) => this.movementCost(m).costMinor);
    const rerunUnknown = rerunCosts.filter((c) => c == null).length + rerunsRun.filter((r) => !consumed.has(`rerun:${r.id}`)).length;
    const rerunKnown = rerunCosts.reduce<number>((a, c) => a + (c ?? 0), 0);

    const perTest = await this.perTest(data);
    const tat = this.turnaroundRows(data, await this.collectedAt(data), now);
    const done = tat.filter((r) => r.releasedAt);
    const sorted = done.map((r) => r.elapsedMinutes).sort((a, b) => a - b);
    const targeted = done.filter((r) => r.targetMinutes);
    const op = (id: string, value: number | null, unit: Metric["unit"], formula: string, source: string, freshness: string | null, known: number, total: number): Metric => ({ id, value, unit, currency: null, basis: "operational", kind: value == null ? "UNKNOWN" : "ACTUAL", formula, source, period, freshness, coverage: { known, total } });

    const metrics: Metric[] = [
      money("revenue.booked", revenue, "invoice", "sum of invoice subtotals (net of discount, excluding VAT), void invoices excluded", "Invoice", newest(data.invoices.map((i) => i.issuedAt)), data.invoices.length, data.invoices.length),
      money("cash.collected", cash, "cash", "sum of successful payments minus refunded amounts", "Payment", newest(data.payments.map((x) => x.createdAt)), data.payments.length, data.payments.length),
      { ...money("receivables.open", open, "open_items", "invoice total minus payments net of refunds, per payer and patient share", "Invoice, Payment", aging.asOf.toISOString(), openRows.length, openRows.length), period: { asOf: aging.asOf.toISOString() } },
      money("cost.reagents", reagent, "operational", "sum of consumed quantity x lot unit cost", "StockMovement", newest(data.movements.map((m) => m.createdAt)), knownMovements, costTotal, reagent == null ? { knownPartMinor: knownCost } : {}),
      money("cost.repeat", rerunUnknown ? null : rerunKnown, "operational", "reagent cost consumed by repeat runs (already part of reagent cost, not additional)", "StockMovement, RerunRequest", newest(rerunMoves.map((m) => m.createdAt)), rerunCosts.filter((c) => c != null).length, rerunCosts.filter((c) => c != null).length + rerunUnknown, rerunUnknown ? { knownPartMinor: rerunKnown } : {}),
      money("cost.sendout", sendOut, "operational", "sum of recorded referral laboratory costs", "SendOutCost", newest(data.sendOuts.map((s) => s.recordedAt)), data.sendOuts.length, data.sendOuts.length),
      money("margin.gross", margin, "operational", "booked revenue - reagent cost - referral cost (gross margin, not profit: no salaries, rent or overheads)", "Invoice, StockMovement, SendOutCost", newest(data.movements.map((m) => m.createdAt)), knownMovements, costTotal),
      op("cost.per_test", perTest.filter((r) => r.costPerRunMinor != null).length, "count", "tests whose every run has a recorded reagent cost; open the drill-down for the cost of each", "StockMovement, ConsumptionRule", newest(data.movements.map((m) => m.createdAt)), perTest.filter((r) => r.costPerRunMinor != null).length, perTest.length),
      op("instrument.activity", data.results.filter((r) => r.instrumentId).length, "count", "results entered per instrument", "Result, QcRun", newest(data.results.map((r) => r.enteredAt)), data.results.length, data.results.length),
      { ...op("instrument.utilisation", null, "percent_bps", "run time / available time: instrument available hours are not recorded, so this is unknown", "Instrument", null, 0, data.instruments.length) },
      op("turnaround", sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : null, "minutes", "median of (release time - collection time, or order time) over released tests", "OrderItem, Specimen, Result", newest(done.map((r) => r.releasedAt)), done.length, tat.length),
      op("turnaround.on_target", targeted.length ? Math.round((targeted.filter((r) => r.status === "DONE_ON_TIME").length / targeted.length) * 10_000) : null, "percent_bps", "released within the test's target / released tests that have a target", "OrderItem, TestDefinition", newest(done.map((r) => r.releasedAt)), targeted.length, done.length),
    ];
    const truncated = [data.invoices, data.payments, data.movements, data.results, data.items, data.qcRuns, data.sendOuts].some((x) => x.length >= MAX_ROWS);
    return { generatedAt: now.toISOString(), period, currency: data.currency, truncated, metrics };
  }

  /** Source rows behind one metric. No patient names: order and invoice numbers only. */
  async drilldown(u: AuthUser, id: string, q: { from?: string; to?: string; labId?: string }, now = new Date()) {
    if (!(DRILLDOWNS as readonly string[]).includes(id)) throw new BadRequestException({ code: "METRIC_UNKNOWN" });
    const data = await this.load(u, q);
    const done = (rows: Record<string, unknown>[]) => ({ id, period: { from: data.p.from, to: data.p.to }, currency: data.currency, rows: rows.slice(0, 500), totalRows: rows.length });
    switch (id as DrillId) {
      case "revenue.booked": return done(data.invoices.map((i) => ({ number: i.number, issuedAt: i.issuedAt, status: i.status, amountMinor: minor(i.subtotal) })));
      case "cash.collected": return done(data.payments.map((x) => ({ at: x.createdAt, method: x.method, payer: x.payer, amountMinor: minor(x.amount) - minor(x.refundedAmount) })));
      case "receivables.open": {
        const aging = await this.finance.aging(u, {});
        const allowed = new Set((await this.prisma.invoice.findMany({ where: { orgId: u.orgId, id: { in: aging.invoices.map((r) => r.invoiceId) }, ...this.labs(u, q.labId) }, select: { id: true } })).map((i) => i.id));
        return done(aging.invoices.filter((r) => allowed.has(r.invoiceId)).map((r) => ({ number: r.invoice, party: r.kind, daysOverdue: r.daysOverdue, bucket: r.bucket, amountMinor: Math.round(r.outstanding * 100) })));
      }
      case "cost.reagents": return done(data.movements.map((m) => { const c = this.movementCost(m); return { at: m.createdAt, ref: m.refId, quantity: c.qty, amountMinor: c.costMinor }; }));
      case "cost.sendout": return done(data.sendOuts.map((s) => ({ at: s.recordedAt, referralLab: s.referralLabName, amountMinor: minor(s.cost) })));
      case "cost.per_test": return done(await this.perTest(data));
      case "instrument.activity": return done(data.instruments.map((n) => ({ instrument: n.name, active: n.active, results: data.results.filter((r) => r.instrumentId === n.id).length, qcRuns: data.qcRuns.filter((r) => r.instrumentId === n.id).length, qcFailures: data.qcRuns.filter((r) => r.instrumentId === n.id && r.status === "FAIL").length, lastResultAt: newest(data.results.filter((r) => r.instrumentId === n.id).map((r) => r.enteredAt)) })));
      case "turnaround": return done(this.turnaroundRows(data, await this.collectedAt(data), now));
    }
  }

  /** Command Center: what needs a person now. Counts only (no patient data); each one links to the screen where it is worked. */
  async commandCenter(u: AuthUser, now = new Date()) {
    const items = await this.commandCenterItems(u, now);
    const [saved] = await this.prisma.$queryRaw<Array<{ body: unknown }>>`select body from command_center_layout where org_id = ${u.orgId} and user_id = ${u.staffId} and surface = 'operations'`;
    return { generatedAt: now.toISOString(), items: applyLayout(items, saved?.body, (i) => i.severity === "CRITICAL") };
  }

  /** Order and hiding only; an empty body restores the default. */
  async saveLayout(u: AuthUser, body: { order?: unknown; hidden?: unknown }) {
    const items = await this.commandCenterItems(u, new Date());
    let layout;
    try { layout = toLayout(body, items.map((i) => i.id), items.filter((i) => i.severity === "CRITICAL").map((i) => i.id)); } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException({ code: "LAYOUT_INVALID", message: e.message });
      throw e;
    }
    if (!layout.order.length && !layout.hidden.length) await this.prisma.$executeRaw`delete from command_center_layout where org_id = ${u.orgId} and user_id = ${u.staffId} and surface = 'operations'`;
    else await this.prisma.$executeRaw`insert into command_center_layout(org_id,user_id,surface,body) values (${u.orgId},${u.staffId},'operations',${JSON.stringify(layout)}::jsonb) on conflict (org_id,user_id,surface) do update set body = excluded.body, updated_at = now()`;
    return layout;
  }

  private async commandCenterItems(u: AuthUser, now: Date) {
    const orgId = u.orgId, lab = this.labs(u), labIds = u.labIds;
    const instrument = labIds.length ? { instrumentId: { in: (await this.prisma.instrument.findMany({ where: { orgId, ...lab }, select: { id: true } })).map((i) => i.id) } } : {};
    const soon = new Date(now.getTime() + 30 * 86_400_000);
    const [criticals, overdueCriticals, qcBlocks, unmatched, stuck, expiring, breached, toCollect, inTransit, rejected, failed, reorder, stages, offline] = await Promise.all([
      this.prisma.criticalAlert.findMany({ where: { orgId, closedAt: null, acknowledgedAt: null, ...(labIds.length ? { result: { specimen: { labId: { in: labIds } } } } : {}) }, select: { notifiedAt: true } }),
      this.prisma.criticalAlert.count({ where: { orgId, closedAt: null, acknowledgedAt: null, ackDeadlineAt: { lt: now }, ...(labIds.length ? { result: { specimen: { labId: { in: labIds } } } } : {}) } }),
      this.prisma.qcBlock.findMany({ where: { orgId, status: "OPEN", ...instrument }, select: { openedAt: true } }),
      this.prisma.unmatchedResult.findMany({ where: { orgId, status: "OPEN", ...instrument }, select: { createdAt: true } }),
      this.prisma.analyzerMessage.findMany({ where: { orgId, processedAt: null, receivedAt: { lt: new Date(now.getTime() - 5 * 60_000) }, ...instrument }, select: { receivedAt: true } }),
      this.prisma.inventoryLot.findMany({ where: { orgId, status: "ACTIVE", qtyOnHand: { gt: 0 }, expiryDate: { lte: soon }, ...lab }, select: { expiryDate: true } }),
      this.prisma.orderItem.findMany({ where: { order: { orgId, ...(lab.labId ? { labId: lab.labId } : {}) }, status: { in: ["PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED"] }, slaAlert: { isNot: null } }, select: { createdAt: true } }),
      this.prisma.specimen.findMany({ where: { orgId, status: "PENDING_COLLECTION", ...lab }, select: { createdAt: true } }),
      this.prisma.specimen.findMany({ where: { orgId, status: "IN_TRANSIT", ...lab }, select: { createdAt: true } }),
      // rejected and not yet replaced: someone still has to arrange the recollection
      this.prisma.specimen.findMany({ where: { orgId, status: "REJECTED", ...lab, order: { status: { not: "CANCELLED" } } }, select: { id: true, createdAt: true } }),
      this.prisma.analyzerMessage.findMany({ where: { orgId, status: "FAILED", receivedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, ...instrument }, select: { receivedAt: true } }),
      this.prisma.inventoryItem.findMany({ where: { orgId, active: true, reorderLevel: { gt: 0 } }, select: { reorderLevel: true, lots: { where: { status: "ACTIVE", ...lab }, select: { qtyOnHand: true, expiryDate: true } } } }),
      this.prisma.orderItem.findMany({ where: { order: { orgId, ...(lab.labId ? { labId: lab.labId } : {}), status: { not: "CANCELLED" } }, status: { in: ["PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED"] } }, select: { status: true, createdAt: true } }),
      // an analyzer gateway that has not been heard from: results may be waiting on the device side
      this.prisma.labGateway.findMany({ where: { orgId, status: "ACTIVE", ...lab, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - GATEWAY_SILENT_MS) } }] }, select: { lastSeenAt: true, createdAt: true } }),
    ]);
    const stage = (id: string, ...statuses: string[]) => { const rows = stages.filter((r) => statuses.includes(r.status)); return item(id, "MEDIUM", rows.length, rows.map((r) => r.createdAt), "/", "OrderItem"); };
    const replaced = new Set((rejected.length ? await this.prisma.specimen.findMany({ where: { orgId, recollectOfId: { in: rejected.map((x) => x.id) } }, select: { recollectOfId: true } }) : []).map((x) => x.recollectOfId));
    const low = reorder.filter((i) => i.lots.reduce((n, l) => n + (!l.expiryDate || l.expiryDate > now ? Number(l.qtyOnHand) : 0), 0) <= Number(i.reorderLevel));
    const item = (id: string, severity: "CRITICAL" | "HIGH" | "MEDIUM", count: number, oldest: (Date | null)[], route: string, source: string) => {
      const t = oldest.filter((x): x is Date => !!x).map((x) => x.getTime());
      return { id, severity, count, oldestAt: t.length ? new Date(Math.min(...t)).toISOString() : null, route, source };
    };
    return [
        item("critical.unacknowledged", "CRITICAL", criticals.length, criticals.map((c) => c.notifiedAt), "/critical", "CriticalAlert"),
        item("critical.overdue", "CRITICAL", overdueCriticals, [], "/critical", "CriticalAlert"),
        item("qc.blocked", "HIGH", qcBlocks.length, qcBlocks.map((b) => b.openedAt), "/qc", "QcBlock"),
        item("analyzer.unmatched", "HIGH", unmatched.length, unmatched.map((r) => r.createdAt), "/devices", "UnmatchedResult"),
        item("analyzer.unprocessed", "HIGH", stuck.length, stuck.map((r) => r.receivedAt), "/devices", "AnalyzerMessage"),
        item("turnaround.breached", "MEDIUM", breached.length, breached.map((r) => r.createdAt), "/", "SlaAlert"),
        item("reagent.expiring_30d", "MEDIUM", expiring.length, expiring.map((l) => l.expiryDate), "/inventory", "InventoryLot"),
        item("reagent.low_stock", "HIGH", low.length, [], "/inventory", "InventoryItem"),
        item("specimen.rejected_open", "HIGH", rejected.filter((x) => !replaced.has(x.id)).length, rejected.filter((x) => !replaced.has(x.id)).map((x) => x.createdAt), "/specimen-exceptions", "Specimen"),
        item("specimen.awaiting_collection", "MEDIUM", toCollect.length, toCollect.map((x) => x.createdAt), "/phleb", "Specimen"),
        item("specimen.in_transit", "MEDIUM", inTransit.length, inTransit.map((x) => x.createdAt), "/accessioning", "Specimen"),
        item("equipment.gateway_silent", "HIGH", offline.length, offline.map((g) => g.lastSeenAt ?? g.createdAt), "/devices", "LabGateway"),
        stage("orders.awaiting_result", "PENDING", "IN_PROGRESS"),
        stage("orders.awaiting_validation", "RESULTED"),
        stage("orders.awaiting_release", "VALIDATED"),
        item("analyzer.failed_7d", "HIGH", failed.length, failed.map((x) => x.receivedAt), "/devices", "AnalyzerMessage"),
    ];
  }
}
