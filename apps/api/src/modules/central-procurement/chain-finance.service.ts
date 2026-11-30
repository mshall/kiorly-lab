import { Inject, Injectable } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { D, round2 } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { FinanceService } from "../business/finance.service";
import { ProcurementService } from "./procurement.service";

/**
 * Consolidated accounting summary across branches. It REUSES the existing finance summary (same definitions of revenue, VAT, refunds, expenses and reagent cost) once per branch and once
 * for the whole organisation, so a branch row and the total can never disagree on a definition. Send-out costs and referrer commissions are not recorded per branch, so they are shown
 * once as unallocated and only in the total. Purchase orders are shown as commitments, not as costs (cost is recognised on consumption, as everywhere else).
 */
@Injectable()
export class ChainFinanceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(FinanceService) private readonly finance: FinanceService, @Inject(ProcurementService) private readonly procurement: ProcurementService) {}

  async summary(u: AuthUser, q: { from?: string; to?: string }) {
    await this.procurement.assertEnabled(u.orgId);
    const labs = await this.prisma.lab.findMany({ where: { orgId: u.orgId, ...(u.labIds.length ? { id: { in: u.labIds } } : {}) }, orderBy: { name: "asc" } });
    const total = await this.finance.summary(u, q);
    type Branch = { labId: string; branch: string; invoices: number; grossSales: number; discounts: number; revenue: number; vatLines: number; refunds: number; collectedTotal: number; reagentCost: number; expenses: number; netBeforeUnallocated: number; marginPercent: number | null; procurementCommitted: number };
    const branches: Branch[] = [];
    for (const lab of labs) {
      const s = await this.finance.summary(u, { ...q, labId: lab.id });
      const branchNet = round2(s.revenue - s.costs.reagents - s.costs.expenses);
      branches.push({ labId: lab.id, branch: lab.name, invoices: s.invoices, grossSales: s.grossSales, discounts: s.discounts, revenue: s.revenue, vatLines: s.vatLines, refunds: s.refunds, collectedTotal: s.collectedTotal, reagentCost: s.costs.reagents, expenses: s.costs.expenses, netBeforeUnallocated: branchNet, marginPercent: s.revenue > 0 ? round2((branchNet / s.revenue) * 100) : null, procurementCommitted: 0 });
    }
    const po = await this.prisma.purchaseOrder.groupBy({ by: ["labId"], where: { orgId: u.orgId, status: { in: ["SENT", "PARTIAL", "RECEIVED"] }, createdAt: { gte: total.period.from, lte: total.period.to }, ...(u.labIds.length ? { labId: { in: u.labIds } } : {}) }, _sum: { total: true } });
    const committed = new Map(po.map((p) => [p.labId, D(p._sum.total ?? 0)]));
    for (const b of branches) b.procurementCommitted = committed.get(b.labId) ?? 0;
    const unallocated = { sendOut: total.costs.sendOut, referrerCommissions: total.costs.referrerCommissions };
    const sum = (k: "invoices" | "grossSales" | "discounts" | "revenue" | "vatLines" | "refunds" | "collectedTotal" | "reagentCost" | "expenses" | "procurementCommitted") => round2(branches.reduce((a, b) => a + (b[k] as number), 0));
    return {
      period: total.period, currency: total.currency, branches, unallocated,
      totals: { invoices: sum("invoices"), grossSales: sum("grossSales"), discounts: sum("discounts"), revenue: sum("revenue"), vatLines: sum("vatLines"), refunds: sum("refunds"), collectedTotal: sum("collectedTotal"), reagentCost: sum("reagentCost"), expenses: sum("expenses"), procurementCommitted: sum("procurementCommitted"), netOperating: total.netOperating, marginPercent: total.marginPercent },
      reconciliation: { organisationRevenue: total.revenue, branchRevenueSum: sum("revenue"), difference: round2(total.revenue - sum("revenue")) },
      note: "Branch figures use the same definitions as the organisation finance summary. Send-out costs and referrer commissions are not recorded per branch: they appear once, unallocated, inside the total net operating figure. Purchase orders are commitments, not costs. Not an audited statement.",
    };
  }
}
