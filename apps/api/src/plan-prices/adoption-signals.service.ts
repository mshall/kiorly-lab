import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { assembleLabAdoptionSnapshot } from "./adoption-signals.core";

@Injectable()
export class AdoptionSignalsService {
  constructor(private readonly prisma: PrismaService) {}

  async snapshotForMarket(market: string, windowDays: number, asOf = new Date()) {
    const marketCode = market.trim().toUpperCase() || "EG";
    const w = Math.min(90, Math.max(1, Math.trunc(windowDays)));
    const windowStart = new Date(asOf.getTime() - w * 86_400_000);

    const orgs = await this.prisma.tenant.findMany({ where: { marketCode }, select: { id: true } });
    const orgIds = orgs.map((o) => o.id);
    if (!orgIds.length) return assembleLabAdoptionSnapshot({ market: marketCode, windowDays: w, rows: [], asOf });

    const releases = await this.prisma.releaseRecord.groupBy({
      by: ["orgId"],
      where: { orgId: { in: orgIds }, releasedAt: { gte: windowStart } },
      _count: { _all: true },
      _min: { releasedAt: true },
      _max: { releasedAt: true },
    });

    const rows = releases.map((r) => ({
      orgId: r.orgId,
      workflowsInWindow: r._count._all,
      firstAt: r._min.releasedAt,
      lastAt: r._max.releasedAt,
    }));

    return assembleLabAdoptionSnapshot({ market: marketCode, windowDays: w, rows, asOf });
  }
}