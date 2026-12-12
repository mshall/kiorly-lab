import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { analyzerView, tatState, type InstrumentLoad } from "./control-tower";

const OPEN_ITEM = ["PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED"] as const;
/** Reads only. A cap on the delayed-item scan is reported, never hidden. */
const ITEM_SCAN_CAP = 2000;

@Injectable()
export class ControlTowerService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async snapshot(orgId: string, opts: { labId?: string; windowHours?: number } = {}, now = new Date()) {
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
      honesty: "Reads existing records only. Reagent availability, staff workload and cost are on their own screens and are not repeated here.",
    };
  }
}
