import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { localDay, marketTimeZone } from "../../common/business-time";
import { analyzerView, tatState, type InstrumentLoad } from "./control-tower";
import { qualityFindings, reorderDrafts, type ItemFacts } from "./procurement-quality";

const OPEN_ITEM = ["PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED"] as const;
/** Reads only. A cap on the delayed-item scan is reported, never hidden. */
const ITEM_SCAN_CAP = 2000;

@Injectable()
export class ControlTowerService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService) {}

  private on(key: string, orgId: string, market: string) { return this.flags.evaluate(key, { orgId, market }).enabled; }

  /** Draft reorder suggestions from stock, open purchase orders and recorded consumption. Creates nothing: a person turns a draft into a purchase order. */
  async reorderDrafts(orgId: string, market: string, labId?: string, now = new Date()) {
    const p = this.prisma; const windowDays = 30; const since = new Date(now.getTime() - windowDays * 86_400_000);
    const soon = new Date(now.getTime() + 30 * 86_400_000);
    if (labId && !(await p.lab.findFirst({ where: { id: labId, orgId }, select: { id: true } }))) throw new NotFoundException("Unknown branch");
    const lab = labId ? { labId } : {};
    const [items, lots, openLines, used] = await Promise.all([
      p.inventoryItem.findMany({ where: { orgId, active: true }, select: { id: true, code: true, name: true, unit: true, reorderLevel: true, reorderQty: true, supplierId: true, supplier: { select: { leadTimeDays: true } } } }),
      p.inventoryLot.findMany({ where: { orgId, ...lab, status: "ACTIVE", qtyOnHand: { gt: 0 } }, select: { itemId: true, qtyOnHand: true, expiryDate: true } }),
      p.purchaseOrderLine.findMany({ where: { orgId, po: { status: { in: ["SENT", "PARTIAL"] }, ...lab } }, select: { itemId: true, qtyOrdered: true, qtyReceived: true } }),
      p.stockMovement.groupBy({ by: ["itemId"], where: { orgId, ...lab, type: "CONSUMPTION", createdAt: { gte: since } }, _sum: { qty: true } }),
    ]);
    const usable = new Map<string, number>(), short = new Map<string, number>(), ordered = new Map<string, number>(), consumed = new Map<string, number>();
    for (const l of lots) {
      if (l.expiryDate && l.expiryDate.getTime() <= now.getTime()) continue;
      usable.set(l.itemId, (usable.get(l.itemId) ?? 0) + Number(l.qtyOnHand));
      if (l.expiryDate && l.expiryDate.getTime() <= soon.getTime()) short.set(l.itemId, (short.get(l.itemId) ?? 0) + Number(l.qtyOnHand));
    }
    for (const o of openLines) ordered.set(o.itemId, (ordered.get(o.itemId) ?? 0) + Math.max(0, Number(o.qtyOrdered) - Number(o.qtyReceived)));
    for (const u of used) consumed.set(u.itemId, Math.abs(Number(u._sum.qty ?? 0)));
    const facts: ItemFacts[] = items.map((i) => ({ itemId: i.id, code: i.code, name: i.name, unit: i.unit, reorderLevel: Number(i.reorderLevel), reorderQty: Number(i.reorderQty), leadTimeDays: i.supplier?.leadTimeDays ?? 7, usableQty: usable.get(i.id) ?? 0, shortDatedQty: short.get(i.id) ?? 0, onOrderQty: ordered.get(i.id) ?? 0, consumedQty: consumed.get(i.id) ?? 0, windowDays, hasApprovedSupplier: i.supplierId != null }));
    return { generatedAt: now.toISOString(), ...reorderDrafts(facts), note: "Drafts only. No purchase order was created and none is sent automatically. A supplier on the item is not an approval of that supplier." };
  }

  private async quality(orgId: string, lab: { labId?: string }, tz: string, now: Date) {
    const p = this.prisma; const today = localDay(now, tz);
    const instruments = await p.instrument.findMany({ where: { orgId, active: true, ...lab }, select: { id: true, name: true } });
    const ids = instruments.map((i) => i.id);
    const [cals, qcs] = await Promise.all([
      p.calibrationRecord.findMany({ where: { orgId, instrumentId: { in: ids } }, orderBy: { performedAt: "desc" }, distinct: ["instrumentId"], select: { id: true, instrumentId: true, performedAt: true, status: true } }),
      p.qcRun.findMany({ where: { orgId, instrumentId: { in: ids } }, orderBy: { runAt: "desc" }, distinct: ["instrumentId"], select: { id: true, instrumentId: true, runAt: true, status: true } }),
    ]);
    return { enabled: true as const, ...qualityFindings({ today, instruments, calibrations: cals.map((c) => ({ instrumentId: c.instrumentId, ref: c.id, on: localDay(c.performedAt, tz), pass: c.status === "PASS" })), qcRuns: qcs.map((q) => ({ instrumentId: q.instrumentId, ref: q.id, on: localDay(q.runAt, tz), pass: q.status === "PASS" })) }) };
  }

  async snapshot(orgId: string, opts: { labId?: string; windowHours?: number; market?: string } = {}, now = new Date()) {
    const p = this.prisma;
    const windowHours = Math.min(72, Math.max(1, opts.windowHours ?? 4));
    const since = new Date(now.getTime() - windowHours * 3_600_000);
    const itemSince = new Date(now.getTime() - 7 * 24 * 3_600_000);
    // A branch id from the query must belong to the caller's organisation; otherwise it is unknown (never echoed, never used as a filter).
    if (opts.labId && !(await p.lab.findFirst({ where: { id: opts.labId, orgId }, select: { id: true } }))) throw new NotFoundException("Unknown branch");
    const lab = opts.labId ? { labId: opts.labId } : {};
    const [specimens, items, openItems, criticals, qcBlocks, instruments, recent] = await Promise.all([
      p.specimen.groupBy({ by: ["status"], where: { orgId, ...lab, createdAt: { gte: itemSince } }, _count: { _all: true } }),
      p.orderItem.groupBy({ by: ["status"], where: { order: { orgId, ...lab }, createdAt: { gte: itemSince } }, _count: { _all: true } }),
      p.orderItem.findMany({ where: { status: { in: [...OPEN_ITEM] }, createdAt: { gte: itemSince }, order: { orgId, ...lab } }, select: { id: true, createdAt: true, test: { select: { code: true, tatMinutes: true, section: true } } }, orderBy: { createdAt: "asc" }, take: ITEM_SCAN_CAP + 1 }),
      p.criticalAlert.findMany({ where: { orgId, status: { in: ["OPEN", "ESCALATED"] } }, select: { id: true, status: true, ackDeadlineAt: true, escalationLevel: true } }),
      p.qcBlock.groupBy({ by: ["instrumentId"], where: { orgId, status: "OPEN" }, _count: { _all: true } }),
      p.instrument.findMany({ where: { orgId, ...lab }, select: { id: true, name: true, active: true, sections: true } }),
      p.result.groupBy({ by: ["instrumentId"], where: { orgId, enteredAt: { gte: since }, instrumentId: { not: null } }, _count: { _all: true } }),
    ]);

    const truncated = openItems.length > ITEM_SCAN_CAP;
    const scanned = truncated ? openItems.slice(0, ITEM_SCAN_CAP) : openItems;
    const tat = { NO_TARGET: 0, ON_TRACK: 0, AT_RISK: 0, BREACHED: 0 } as Record<string, number>;
    const bySection = new Map<string, { AT_RISK: number; BREACHED: number }>();
    for (const it of scanned) {
      const s = tatState(now, it.createdAt, it.test.tatMinutes);
      tat[s.state] += 1;
      if (s.state === "AT_RISK" || s.state === "BREACHED") {
        const row = bySection.get(it.test.section) ?? { AT_RISK: 0, BREACHED: 0 };
        row[s.state] += 1; bySection.set(it.test.section, row);
      }
    }
    const blocksBy = new Map(qcBlocks.map((b) => [b.instrumentId, b._count._all]));
    const loadBy = new Map(recent.map((r) => [r.instrumentId as string, r._count._all]));
    const load: InstrumentLoad[] = instruments.map((i) => ({ id: i.id, name: i.name, active: i.active, sections: i.sections as string[], openQcBlocks: blocksBy.get(i.id) ?? 0, recentResults: loadBy.get(i.id) ?? 0 }));
    const view = analyzerView(load);

    return {
      generatedAt: now.toISOString(), scope: { labId: opts.labId ?? "all branches of the organisation", itemWindowDays: 7, resultWindowHours: windowHours },
      specimens: Object.fromEntries(specimens.map((s) => [s.status, s._count._all])),
      orderItems: Object.fromEntries(items.map((s) => [s.status, s._count._all])),
      turnaround: { ...tat, scanned: scanned.length, truncated, bySection: [...bySection].map(([section, v]) => ({ section, ...v })),
        method: "Rule on elapsed time against each test's own turnaround target (80 percent elapsed = at risk). Tests without a target are counted as NO_TARGET, never as on track. This is not a delay prediction." },
      criticals: { unacknowledged: criticals.length, pastDeadline: criticals.filter((c) => c.ackDeadlineAt.getTime() < now.getTime()).length, escalated: criticals.filter((c) => c.status === "ESCALATED").length,
        note: "A sent notification is not an acknowledgement: these are alerts nobody has acknowledged." },
      analyzers: { ...view, openQcBlocks: [...blocksBy.values()].reduce((a, b) => a + b, 0), method: "Load is results entered in the window, not queue length. Suggestions are proposals for a supervisor; nothing is moved automatically, and a peer must serve the same section and have no open QC block." },
      qualityFindings: opts.market && this.on("lab.quality_findings", orgId, opts.market) && marketTimeZone(opts.market) ? await this.quality(orgId, lab, marketTimeZone(opts.market) as string, now) : { enabled: false as const },
      honesty: "Reads existing records only. Reagent availability, staff workload and cost are on their own screens and are not repeated here.",
    };
  }
}
