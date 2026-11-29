import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { D } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { round3 } from "./stock-math";

const DAY = 86_400_000;
const dayStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
/** Effective expiry of a lot once opened: the earlier of the label expiry and opened date + stability days. Pure. */
export function openedExpiry(labelExpiry: Date | null, openedAt: Date, stabilityDays: number): Date {
  const byStability = dayStart(new Date(openedAt.getTime() + stabilityDays * DAY));
  return labelExpiry && labelExpiry < byStability ? labelExpiry : byStability;
}

/** Inventory completion (ADR-090): opened-reagent stability, supplier recalls with quarantine and impact, supplier returns, branch transfers. All stock movements are recorded; stock never goes below zero. */
@Injectable()
export class InventoryExtService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  private async lockLot(tx: Prisma.TransactionClient, orgId: string, id: string) {
    const rows = await tx.$queryRaw<{ id: string; itemId: string; labId: string; qtyOnHand: Prisma.Decimal; status: string; unitCost: Prisma.Decimal; lotNumber: string; expiryDate: Date | null }[]>`SELECT id, "itemId", "labId", "qtyOnHand", status, "unitCost", "lotNumber", "expiryDate" FROM "InventoryLot" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE`;
    if (!rows[0]) throw new NotFoundException({ code: "LOT_NOT_FOUND" });
    return rows[0];
  }

  // ---- opened-reagent stability
  async setStability(u: AuthUser, itemId: string, days: number | null) {
    const it = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, orgId: u.orgId } });
    if (!it) throw new NotFoundException({ code: "ITEM_NOT_FOUND" });
    await this.prisma.inventoryItem.update({ where: { id: itemId }, data: { openedStabilityDays: days } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.stability", entityType: "InventoryItem", entityId: itemId, meta: { days } });
    return { itemId, openedStabilityDays: days };
  }
  async openLot(u: AuthUser, lotId: string) {
    return this.prisma.$transaction(async (tx) => {
      const lot = await tx.inventoryLot.findFirst({ where: { id: lotId, orgId: u.orgId }, include: { item: true } });
      if (!lot) throw new NotFoundException({ code: "LOT_NOT_FOUND" });
      if (lot.openedAt) throw new ConflictException({ code: "ALREADY_OPENED", openedAt: lot.openedAt });
      if (!lot.item.openedStabilityDays) throw new UnprocessableEntityException({ code: "STABILITY_NOT_SET", message: "set the opened stability (days) on the item first" });
      if (lot.status !== "ACTIVE") throw new ConflictException({ code: "LOT_NOT_ACTIVE", status: lot.status });
      const now = new Date();
      const eff = openedExpiry(lot.expiryDate, now, lot.item.openedStabilityDays);
      const row = await tx.inventoryLot.update({ where: { id: lotId }, data: { openedAt: now, originalExpiryDate: lot.originalExpiryDate ?? lot.expiryDate, expiryDate: eff } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.lot_opened", entityType: "InventoryLot", entityId: lotId, meta: { effectiveExpiry: eff.toISOString().slice(0, 10) } }, tx);
      return { ...row, qtyReceived: D(row.qtyReceived), qtyOnHand: D(row.qtyOnHand), unitCost: D(row.unitCost) };
    });
  }

  // ---- recalls
  async createRecall(u: AuthUser, b: { itemId: string; lotNumbers: string[]; reason: string; source?: string }) {
    if (!(await this.prisma.inventoryItem.findFirst({ where: { id: b.itemId, orgId: u.orgId } }))) throw new NotFoundException({ code: "ITEM_NOT_FOUND" });
    return this.prisma.$transaction(async (tx) => {
      const lots = await tx.inventoryLot.findMany({ where: { orgId: u.orgId, itemId: b.itemId, lotNumber: { in: b.lotNumbers }, status: { not: "QUARANTINE" } } });
      for (const l of lots) await tx.inventoryLot.update({ where: { id: l.id }, data: { status: "QUARANTINE", statusBeforeQuarantine: l.status, quarantineReason: `recall: ${b.reason}`.slice(0, 200) } });
      const r = await tx.inventoryRecall.create({ data: { orgId: u.orgId, itemId: b.itemId, lotNumbers: b.lotNumbers, reason: b.reason, source: b.source, lotsQuarantined: lots.length, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.recall", entityType: "InventoryRecall", entityId: r.id, meta: { lots: lots.length, lotNumbers: b.lotNumbers } }, tx);
      return { ...r, quarantinedLotIds: lots.map((l) => l.id) };
    });
  }
  listRecalls(orgId: string) { return this.prisma.inventoryRecall.findMany({ where: { orgId }, orderBy: { createdAt: "desc" }, take: 100 }); }

  /** What was consumed from the recalled lots and which orders it touched (and whether their reports were released), so the lab can judge the impact. */
  async impact(orgId: string, recallId: string) {
    const r = await this.prisma.inventoryRecall.findFirst({ where: { id: recallId, orgId } });
    if (!r) throw new NotFoundException({ code: "RECALL_NOT_FOUND" });
    const lots = await this.prisma.inventoryLot.findMany({ where: { orgId, itemId: r.itemId, lotNumber: { in: r.lotNumbers } } });
    const mv = await this.prisma.stockMovement.findMany({ where: { orgId, lotId: { in: lots.map((l) => l.id) }, type: "CONSUMPTION" } });
    const itemIds = [...new Set(mv.filter((m) => m.refType === "RUN" && m.refId?.startsWith("item:")).map((m) => m.refId!.slice(5)))];
    const items = await this.prisma.orderItem.findMany({ where: { id: { in: itemIds } }, include: { order: { select: { id: true, orderNumber: true } }, test: { select: { code: true } }, results: { select: { status: true } } } });
    return {
      recallId, lots: lots.map((l) => ({ id: l.id, lotNumber: l.lotNumber, labId: l.labId, status: l.status, qtyOnHand: D(l.qtyOnHand) })),
      consumedQty: round3(mv.reduce((a, m) => a - D(m.qty), 0)),
      affected: items.map((i) => ({ orderId: i.order.id, orderNumber: i.order.orderNumber, testCode: i.test.code, released: i.results.some((x) => x.status === "RELEASED"), resultStatuses: i.results.map((x) => x.status) })),
      note: "Review released results with the manufacturer's notice; use the correction workflow where a result is affected.",
    };
  }
  /** Back to the previous status only by an owner or director, with a note (the recall may be closed only when no lot of it is still quarantined). */
  async releaseLot(u: AuthUser, lotId: string, note: string) {
    if (!["OWNER", "LAB_DIRECTOR"].includes(u.role)) throw new ForbiddenException({ code: "DIRECTOR_REQUIRED" });
    if (note.trim().length < 10) throw new BadRequestException({ code: "NOTE_REQUIRED" });
    const l = await this.prisma.inventoryLot.findFirst({ where: { id: lotId, orgId: u.orgId } });
    if (!l) throw new NotFoundException({ code: "LOT_NOT_FOUND" });
    if (l.status !== "QUARANTINE") throw new ConflictException({ code: "LOT_NOT_QUARANTINED", status: l.status });
    const row = await this.prisma.inventoryLot.update({ where: { id: lotId }, data: { status: l.statusBeforeQuarantine ?? "ACTIVE", statusBeforeQuarantine: null, quarantineReason: null } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.quarantine_released", entityType: "InventoryLot", entityId: lotId, meta: { note: note.slice(0, 200) } });
    return row;
  }
  async closeRecall(u: AuthUser, id: string) {
    const r = await this.prisma.inventoryRecall.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "RECALL_NOT_FOUND" });
    const still = await this.prisma.inventoryLot.count({ where: { orgId: u.orgId, itemId: r.itemId, lotNumber: { in: r.lotNumbers }, status: "QUARANTINE", qtyOnHand: { gt: 0 } } });
    if (still) throw new ConflictException({ code: "LOTS_STILL_QUARANTINED", lots: still, message: "dispose or return the recalled stock first" });
    const out = await this.prisma.inventoryRecall.update({ where: { id }, data: { status: "CLOSED", closedBy: u.staffId, closedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.recall_closed", entityType: "InventoryRecall", entityId: id });
    return out;
  }

  // ---- supplier returns
  async returnToSupplier(u: AuthUser, b: { lotId: string; qty: number; reason: string }) {
    return this.prisma.$transaction(async (tx) => {
      const lot = await this.lockLot(tx, u.orgId, b.lotId);
      const item = await tx.inventoryItem.findUniqueOrThrow({ where: { id: lot.itemId } });
      if (!item.supplierId) throw new UnprocessableEntityException({ code: "ITEM_HAS_NO_SUPPLIER" });
      if (b.qty > D(lot.qtyOnHand)) throw new UnprocessableEntityException({ code: "NEGATIVE_STOCK", onHand: D(lot.qtyOnHand) });
      const left = round3(D(lot.qtyOnHand) - b.qty);
      await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyOnHand: left, ...(left === 0 ? { status: "DEPLETED" } : {}) } });
      const ret = await tx.supplierReturn.create({ data: { orgId: u.orgId, supplierId: item.supplierId, itemId: lot.itemId, lotId: lot.id, qty: b.qty, reason: b.reason, createdBy: u.staffId } });
      await tx.stockMovement.create({ data: { orgId: u.orgId, labId: lot.labId, itemId: lot.itemId, lotId: lot.id, type: "RETURN_TO_SUPPLIER", qty: -b.qty, unitCost: D(lot.unitCost), refType: "SupplierReturn", refId: ret.id, memo: b.reason, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.supplier_return", entityType: "SupplierReturn", entityId: ret.id, meta: { qty: b.qty } }, tx);
      return { ...ret, qty: D(ret.qty) };
    });
  }
  async creditReturn(u: AuthUser, id: string, amount: number) {
    const r = await this.prisma.supplierReturn.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "RETURN_NOT_FOUND" });
    if (r.status === "CREDITED") throw new ConflictException({ code: "ALREADY_CREDITED" });
    const out = await this.prisma.supplierReturn.update({ where: { id }, data: { status: "CREDITED", creditAmount: amount, creditedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.supplier_credit", entityType: "SupplierReturn", entityId: id, meta: { amount } });
    return { ...out, qty: D(out.qty), creditAmount: D(out.creditAmount!) };
  }
  returns(orgId: string) { return this.prisma.supplierReturn.findMany({ where: { orgId }, orderBy: { createdAt: "desc" }, take: 200 }).then((rows) => rows.map((r) => ({ ...r, qty: D(r.qty), creditAmount: r.creditAmount == null ? null : D(r.creditAmount) }))); }

  // ---- branch transfers
  async dispatch(u: AuthUser, b: { lotId: string; toLabId: string; qty: number; note?: string }) {
    if (!(await this.prisma.lab.findFirst({ where: { id: b.toLabId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "LAB_NOT_FOUND" });
    return this.prisma.$transaction(async (tx) => {
      const lot = await this.lockLot(tx, u.orgId, b.lotId);
      if (lot.labId === b.toLabId) throw new BadRequestException({ code: "SAME_LAB" });
      if (u.labIds.length && !u.labIds.includes(lot.labId)) throw new ForbiddenException({ code: "LAB_NOT_ALLOWED" });
      if (lot.status !== "ACTIVE") throw new ConflictException({ code: "LOT_NOT_TRANSFERABLE", status: lot.status, message: "quarantined, expired or depleted stock is not transferred" });
      if (lot.expiryDate && lot.expiryDate.getTime() + DAY <= Date.now()) throw new ConflictException({ code: "LOT_EXPIRED" });
      if (b.qty > D(lot.qtyOnHand)) throw new UnprocessableEntityException({ code: "NEGATIVE_STOCK", onHand: D(lot.qtyOnHand) });
      const left = round3(D(lot.qtyOnHand) - b.qty);
      await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyOnHand: left, ...(left === 0 ? { status: "DEPLETED" } : {}) } });
      const t = await tx.stockTransfer.create({ data: { orgId: u.orgId, fromLabId: lot.labId, toLabId: b.toLabId, itemId: lot.itemId, lotId: lot.id, qty: b.qty, unitCost: D(lot.unitCost), note: b.note, createdBy: u.staffId } });
      await tx.stockMovement.create({ data: { orgId: u.orgId, labId: lot.labId, itemId: lot.itemId, lotId: lot.id, type: "TRANSFER_OUT", qty: -b.qty, unitCost: D(lot.unitCost), refType: "StockTransfer", refId: t.id, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.transfer_dispatch", entityType: "StockTransfer", entityId: t.id, meta: { qty: b.qty, to: b.toLabId } }, tx);
      return { ...t, qty: D(t.qty), unitCost: D(t.unitCost) };
    });
  }
  /** The receiving branch confirms; the lot is created (or topped up) there with the same lot number, expiry and cost, and keeps its opened-expiry. */
  async receiveTransfer(u: AuthUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.stockTransfer.findFirst({ where: { id, orgId: u.orgId } });
      if (!t) throw new NotFoundException({ code: "TRANSFER_NOT_FOUND" });
      if (t.status !== "IN_TRANSIT") throw new ConflictException({ code: "TRANSFER_NOT_IN_TRANSIT", status: t.status });
      if (u.labIds.length && !u.labIds.includes(t.toLabId)) throw new ForbiddenException({ code: "LAB_NOT_ALLOWED" });
      const src = await tx.inventoryLot.findUniqueOrThrow({ where: { id: t.lotId } });
      const dest = await tx.inventoryLot.upsert({
        where: { itemId_labId_lotNumber: { itemId: t.itemId, labId: t.toLabId, lotNumber: src.lotNumber } },
        create: { orgId: u.orgId, itemId: t.itemId, labId: t.toLabId, lotNumber: src.lotNumber, expiryDate: src.expiryDate, originalExpiryDate: src.originalExpiryDate, openedAt: src.openedAt, qtyReceived: t.qty, qtyOnHand: t.qty, unitCost: t.unitCost },
        update: { qtyOnHand: { increment: t.qty }, qtyReceived: { increment: t.qty }, status: "ACTIVE" },
      });
      await tx.stockTransfer.update({ where: { id }, data: { status: "RECEIVED", receivedBy: u.staffId, receivedAt: new Date(), toLotId: dest.id } });
      await tx.stockMovement.create({ data: { orgId: u.orgId, labId: t.toLabId, itemId: t.itemId, lotId: dest.id, type: "TRANSFER_IN", qty: t.qty, unitCost: t.unitCost, refType: "StockTransfer", refId: t.id, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.transfer_receive", entityType: "StockTransfer", entityId: id, meta: { toLotId: dest.id } }, tx);
      return { id, status: "RECEIVED" as const, toLotId: dest.id };
    });
  }
  async cancelTransfer(u: AuthUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.stockTransfer.findFirst({ where: { id, orgId: u.orgId } });
      if (!t) throw new NotFoundException({ code: "TRANSFER_NOT_FOUND" });
      if (t.status !== "IN_TRANSIT") throw new ConflictException({ code: "TRANSFER_NOT_IN_TRANSIT", status: t.status });
      await tx.inventoryLot.update({ where: { id: t.lotId }, data: { qtyOnHand: { increment: t.qty }, status: "ACTIVE" } });
      await tx.stockTransfer.update({ where: { id }, data: { status: "CANCELLED" } });
      await tx.stockMovement.create({ data: { orgId: u.orgId, labId: t.fromLabId, itemId: t.itemId, lotId: t.lotId, type: "TRANSFER_IN", qty: t.qty, unitCost: t.unitCost, refType: "StockTransfer", refId: t.id, memo: "transfer cancelled, stock returned", createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inventory.transfer_cancel", entityType: "StockTransfer", entityId: id }, tx);
      return { id, status: "CANCELLED" as const };
    });
  }
  transfers(orgId: string, status?: string) { return this.prisma.stockTransfer.findMany({ where: { orgId, ...(status ? { status: status as never } : {}) }, orderBy: { createdAt: "desc" }, take: 200 }).then((rows) => rows.map((r) => ({ ...r, qty: D(r.qty), unitCost: D(r.unitCost) }))); }
}
