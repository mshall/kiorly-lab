import { Inject, Injectable } from "@nestjs/common";
import type { Edition } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { D, round2, type Db } from "../common/db";
import { decideEntitlement } from "@kiorly/commerce-kernel";
import type { Capability, EntitlementsPort, PriceBookPort, PriceQuery } from "./ports";
import { LAB_PLAN_CATALOG } from "./plan-catalog";

/** Plan entitlements on the commerce kernel (decideEntitlement over LAB_PLAN_CATALOG): plan capabilities; after a downgrade to Lite the previous edition's
 * capabilities stay READ-ONLY until the grace date (SUB-01, data is never deleted). */
@Injectable()
export class LocalEntitlements implements EntitlementsPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  async edition(orgId: string): Promise<Edition> {
    const t = await this.prisma.tenant.findUnique({ where: { id: orgId }, select: { edition: true } });
    return t?.edition ?? "LITE";
  }
  async has(orgId: string, capability: Capability, opts: { readOnlyRequest?: boolean } = {}): Promise<boolean> {
    const edition = await this.edition(orgId);
    if (LAB_PLAN_CATALOG.get(edition).capabilities.includes(capability)) return true;
    const s = opts.readOnlyRequest ? await this.prisma.orgSubscription.findUnique({ where: { orgId } }) : null;
    return decideEntitlement(LAB_PLAN_CATALOG, { edition, status: s?.status ?? "ACTIVE", previousEdition: s?.previousEdition ?? null, liteReadOnlyGraceUntil: s?.liteReadOnlyGraceUntil ?? null }, capability, opts).allowed;
  }
}

@Injectable()
export class LocalPriceBook implements PriceBookPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async resolve(q: PriceQuery, db: Db = this.prisma): Promise<number> {
    const at = q.at ?? new Date();
    const lists: string[] = [];
    if (q.priceListId) lists.push(q.priceListId);
    const def = await db.priceList.findFirst({ where: { orgId: q.orgId, isDefault: true, active: true } });
    if (def && !lists.includes(def.id)) lists.push(def.id);
    for (const id of lists) {
      const row = await db.priceListItem.findFirst({
        where: {
          orgId: q.orgId, priceListId: id, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
          ...(q.testId ? { testId: q.testId } : { packageId: q.packageId }),
        },
        orderBy: { version: "desc" },
      });
      if (row) return D(row.amount);
    }
    if (q.testId) return D((await db.testDefinition.findFirst({ where: { id: q.testId, orgId: q.orgId } }))?.price ?? 0);
    if (q.packageId) return D((await db.testPackage.findFirst({ where: { id: q.packageId, orgId: q.orgId } }))?.price ?? 0);
    return 0;
  }

  async set(i: { orgId: string; priceListId: string; testId?: string; packageId?: string; amount: number; actorId: string }, db: Db = this.prisma) {
    const where = { orgId: i.orgId, priceListId: i.priceListId, effectiveTo: null, ...(i.testId ? { testId: i.testId } : { packageId: i.packageId }) };
    const cur = await db.priceListItem.findFirst({ where, orderBy: { version: "desc" } });
    const now = new Date();
    if (cur) await db.priceListItem.update({ where: { id: cur.id }, data: { effectiveTo: now } });
    const version = (cur?.version ?? 0) + 1;
    await db.priceListItem.create({
      data: { orgId: i.orgId, priceListId: i.priceListId, testId: i.testId, packageId: i.packageId, amount: round2(i.amount), version, effectiveFrom: now, createdBy: i.actorId },
    });
    // keep the catalogue's "current price" mirror in step when this is the default list
    const list = await db.priceList.findUnique({ where: { id: i.priceListId } });
    if (list?.isDefault) {
      if (i.testId) await db.testDefinition.update({ where: { id: i.testId }, data: { price: round2(i.amount) } });
      if (i.packageId) await db.testPackage.update({ where: { id: i.packageId }, data: { price: round2(i.amount) } });
    }
    return { version };
  }
}

