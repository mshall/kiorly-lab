import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
  assembleLabBillingReadSnapshot,
  type LabBillingReadSnapshot,
  type LabOrgBillingFact,
} from "./billing-projection.core";

function isActiveAt(validFrom: Date, validTo: Date | null, at: Date): boolean {
  if (validFrom.getTime() > at.getTime()) return false;
  if (!validTo) return true;
  return validTo.getTime() > at.getTime();
}

/**
 * FINAL-017 — Lab OrgSubscription × active PlanPrice projection for Control Center.
 */
@Injectable()
export class BillingProjectionService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async snapshotForMarket(market: string, asOf: Date = new Date()): Promise<LabBillingReadSnapshot> {
    const marketCode = market.trim().toUpperCase() || "EG";
    const [subs, tenants, prices, invoices] = await Promise.all([
      this.prisma.orgSubscription.findMany(),
      this.prisma.tenant.findMany({
        where: { marketCode },
        select: { id: true, externalOrgId: true, edition: true, marketCode: true },
      }),
      this.prisma.planPrice.findMany({ where: { marketCode } }),
      this.prisma.subscriptionInvoice.findMany({
        orderBy: { issuedAt: "desc" },
        take: 500,
        select: { id: true, orgId: true, number: true },
      }),
    ]);

    const tenantById = new Map(tenants.map((t) => [t.id, t]));
    const invoicesByOrg = new Map<string, string[]>();
    for (const inv of invoices) {
      if (!tenantById.has(inv.orgId)) continue;
      const list = invoicesByOrg.get(inv.orgId) ?? [];
      if (list.length < 5) list.push(inv.number || inv.id);
      invoicesByOrg.set(inv.orgId, list);
    }

    const facts: LabOrgBillingFact[] = [];
    for (const sub of subs) {
      const tenant = tenantById.get(sub.orgId);
      if (!tenant) continue;
      const interval = String(sub.interval || "MONTHLY").toUpperCase();
      const edition = String(tenant.edition);
      const active = prices
        .filter(
          (p) =>
            p.edition === edition &&
            p.marketCode === marketCode &&
            p.interval.toUpperCase() === interval &&
            isActiveAt(p.validFrom, p.validTo, asOf),
        )
        .sort((a, b) => b.priceVersion - a.priceVersion)[0];
      // Prefer MONTHLY catalogue when sub interval unknown and monthly exists
      const fallback =
        active ??
        prices
          .filter(
            (p) =>
              p.edition === edition &&
              p.marketCode === marketCode &&
              p.interval.toUpperCase() === "MONTHLY" &&
              isActiveAt(p.validFrom, p.validTo, asOf),
          )
          .sort((a, b) => b.priceVersion - a.priceVersion)[0];

      facts.push({
        orgId: sub.orgId,
        externalOrgId: tenant.externalOrgId,
        subscriptionId: sub.id,
        status: sub.status,
        interval: sub.interval,
        edition,
        marketCode: tenant.marketCode,
        currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
        currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
        autoRenew: Boolean(sub.autoRenew),
        downgradedToLiteAt: sub.downgradedToLiteAt?.toISOString() ?? null,
        planPriceAmount: fallback ? fallback.amount.toFixed(2) : null,
        planPriceCurrency: fallback?.currency ?? null,
        planPriceVersion: fallback?.priceVersion ?? null,
        invoiceRefs: invoicesByOrg.get(sub.orgId) ?? [],
      });
    }

    return assembleLabBillingReadSnapshot({ market: marketCode, facts, asOf });
  }
}
