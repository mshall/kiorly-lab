import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { hasPermission } from "../../auth/rbac";
import { AuditService } from "../../audit/audit.service";
import { D, nextSequence, pad, round2 } from "../../common/db";
import { resolveLabId } from "../../common/lab-scope";
import { PrismaService } from "../../prisma/prisma.service";
import { InventoryService } from "../inventory/inventory.service";
import { canMove, consolidate, estimateUnitCost, mergeLines, selfDecision } from "./procurement.logic";

/**
 * Central procurement across branches (L-P1-11, second half). A branch requests stock; head office approves (maker-checker: never the requester); approved requests of several branches are
 * consolidated into ordinary purchase orders, one per supplier, created by the existing inventory module (so receiving, lots, costs and the ledger are unchanged). Off by default
 * per organisation; turning it off deletes nothing. A branch user restricted to some branches sees and creates requests only for those.
 */
@Injectable()
export class ProcurementService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(InventoryService) private readonly inventory: InventoryService) {}

  async status(orgId: string) { const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { centralProcurementEnabled: true } }); return { enabled: t.centralProcurementEnabled, scope: ["central procurement requests, approval and consolidated purchase orders", "consolidated accounting summary"] }; }
  async setEnabled(u: AuthUser, enabled: boolean) {
    await this.prisma.tenant.update({ where: { id: u.orgId }, data: { centralProcurementEnabled: enabled } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "central_procurement.setting", entityType: "Tenant", entityId: u.orgId, meta: { enabled } });
    return this.status(u.orgId);
  }
  async assertEnabled(orgId: string) { if (!(await this.status(orgId)).enabled) throw new ForbiddenException({ code: "CENTRAL_PROCUREMENT_DISABLED" }); }

  private scope(u: AuthUser) { return u.labIds.length ? { labId: { in: u.labIds } } : {}; }
  private async view(orgId: string, id: string, u?: AuthUser) {
    const r = await this.prisma.procurementRequest.findFirst({ where: { id, orgId, ...(u ? this.scope(u) : {}) }, include: { lines: true } });
    if (!r) throw new NotFoundException({ code: "PROCUREMENT_REQUEST_NOT_FOUND" });
    return this.present(r);
  }
  private present(r: { lines: { id: string; itemId: string; qty: unknown; purchaseOrderId: string | null }[] } & Record<string, unknown>) {
    return { ...r, lines: r.lines.map((l) => ({ id: l.id, itemId: l.itemId, qty: D(l.qty as never), purchaseOrderId: l.purchaseOrderId })) };
  }

  async create(u: AuthUser, b: { labId?: string; note?: string; lines: { itemId: string; qty: number }[] }) {
    await this.assertEnabled(u.orgId);
    const labId = await resolveLabId(this.prisma, u, b.labId);
    const lines = mergeLines(b.lines);
    const items = await this.prisma.inventoryItem.findMany({ where: { orgId: u.orgId, id: { in: lines.map((l) => l.itemId) }, active: true }, select: { id: true } });
    if (items.length !== lines.length) throw new NotFoundException({ code: "ITEM_NOT_FOUND" });
    const r = await this.prisma.$transaction(async (tx) => {
      const y = new Date().getUTCFullYear();
      const number = `PR-${y}-${pad(await nextSequence(tx, u.orgId, `procurement-request:${y}`), 6)}`;
      const req = await tx.procurementRequest.create({ data: { orgId: u.orgId, labId, number, note: b.note, requestedBy: u.staffId, lines: { create: lines.map((l) => ({ orgId: u.orgId, itemId: l.itemId, qty: l.qty })) } }, include: { lines: true } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "procurement.create", entityType: "ProcurementRequest", entityId: req.id, meta: { number, labId, lines: lines.length } }, tx);
      return req;
    });
    return this.present(r);
  }

  async list(u: AuthUser, q: { status?: string; labId?: string }) {
    await this.assertEnabled(u.orgId);
    const rows = await this.prisma.procurementRequest.findMany({ where: { orgId: u.orgId, ...this.scope(u), ...(q.status ? { status: q.status as never } : {}), ...(q.labId ? { labId: q.labId } : {}) }, include: { lines: true }, orderBy: { createdAt: "desc" }, take: 200 });
    return rows.map((r) => this.present(r));
  }
  async get(u: AuthUser, id: string) { await this.assertEnabled(u.orgId); return this.view(u.orgId, id, u); }

  /** Atomic status change: the conditional UPDATE is the lock, so two people cannot both approve (or approve and cancel) the same request. */
  private async move(u: AuthUser, id: string, to: "SUBMITTED" | "APPROVED" | "REJECTED" | "CANCELLED", data: Record<string, unknown>, action: string, meta?: Record<string, unknown>) {
    const cur = await this.prisma.procurementRequest.findFirst({ where: { id, orgId: u.orgId, ...this.scope(u) } });
    if (!cur) throw new NotFoundException({ code: "PROCUREMENT_REQUEST_NOT_FOUND" });
    if (!canMove(cur.status, to)) throw new ConflictException({ code: "PROCUREMENT_ILLEGAL_TRANSITION", from: cur.status, to });
    if ((to === "APPROVED" || to === "REJECTED") && selfDecision(cur.requestedBy, u.staffId)) throw new ConflictException({ code: "SELF_APPROVAL_NOT_ALLOWED", message: "another person must decide on this request" });
    const r = await this.prisma.procurementRequest.updateMany({ where: { id, orgId: u.orgId, status: cur.status }, data: { status: to, ...data } });
    if (r.count !== 1) throw new ConflictException({ code: "PROCUREMENT_ILLEGAL_TRANSITION", from: "CHANGED", to });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action, entityType: "ProcurementRequest", entityId: id, meta: { number: cur.number, ...meta } });
    return this.view(u.orgId, id);
  }
  async submit(u: AuthUser, id: string) { await this.assertEnabled(u.orgId); return this.move(u, id, "SUBMITTED", { submittedAt: new Date() }, "procurement.submit"); }
  async approve(u: AuthUser, id: string, note?: string) { await this.assertEnabled(u.orgId); return this.move(u, id, "APPROVED", { decidedBy: u.staffId, decidedAt: new Date(), decisionNote: note }, "procurement.approve"); }
  async reject(u: AuthUser, id: string, reason: string) { await this.assertEnabled(u.orgId); return this.move(u, id, "REJECTED", { decidedBy: u.staffId, decidedAt: new Date(), decisionNote: reason }, "procurement.reject"); }
  async cancel(u: AuthUser, id: string) {
    await this.assertEnabled(u.orgId);
    const cur = await this.prisma.procurementRequest.findFirst({ where: { id, orgId: u.orgId, ...this.scope(u) } });
    if (!cur) throw new NotFoundException({ code: "PROCUREMENT_REQUEST_NOT_FOUND" });
    if (cur.requestedBy !== u.staffId && !hasPermission(u.role, "procurement.approve")) throw new ForbiddenException({ code: "NOT_YOUR_REQUEST" });
    return this.move(u, id, "CANCELLED", {}, "procurement.cancel");
  }

  /**
   * Head-office view: approved requests (to be ordered) summed per item and per branch, with the preferred supplier, estimated cost and the stock already on hand across branches,
   * plus how many requests still wait for approval. Read-only.
   */
  async consolidated(u: AuthUser) {
    await this.assertEnabled(u.orgId);
    const reqs = await this.prisma.procurementRequest.findMany({ where: { orgId: u.orgId, ...this.scope(u), status: "APPROVED" }, include: { lines: true }, orderBy: { createdAt: "asc" } });
    const pending = await this.prisma.procurementRequest.count({ where: { orgId: u.orgId, ...this.scope(u), status: "SUBMITTED" } });
    const merged = consolidate(reqs.map((r) => ({ id: r.id, number: r.number, labId: r.labId, status: r.status, lines: r.lines.map((l) => ({ itemId: l.itemId, qty: D(l.qty) })) })));
    const itemIds = merged.map((m) => m.itemId);
    const [items, labs, lots] = await Promise.all([
      this.prisma.inventoryItem.findMany({ where: { orgId: u.orgId, id: { in: itemIds } }, include: { supplier: { select: { id: true, name: true } } } }),
      this.prisma.lab.findMany({ where: { orgId: u.orgId }, select: { id: true, name: true } }),
      this.prisma.inventoryLot.groupBy({ by: ["itemId"], where: { orgId: u.orgId, itemId: { in: itemIds }, status: "ACTIVE" }, _sum: { qtyOnHand: true } }),
    ]);
    const item = new Map(items.map((i) => [i.id, i])), lab = new Map(labs.map((l) => [l.id, l.name])), onHand = new Map(lots.map((l) => [l.itemId, D(l._sum.qtyOnHand ?? 0)]));
    const rows = merged.map((m) => {
      const i = item.get(m.itemId)!;
      const unitCost = estimateUnitCost({ lastUnitCost: i.lastUnitCost ? D(i.lastUnitCost) : null, avgUnitCost: D(i.avgUnitCost) });
      return { itemId: m.itemId, code: i.code, name: i.name, unit: i.unit, supplier: i.supplier ? { id: i.supplier.id, name: i.supplier.name } : null, totalQty: m.totalQty, estUnitCost: unitCost, estCost: round2(m.totalQty * unitCost), onHandAllBranches: onHand.get(m.itemId) ?? 0, byBranch: m.byBranch.map((b) => ({ ...b, branch: lab.get(b.labId) ?? "?" })) };
    });
    const bySupplier = new Map<string, { supplierId: string | null; supplier: string; items: number; estCost: number }>();
    for (const r of rows) { const k = r.supplier?.id ?? "none"; const s = bySupplier.get(k) ?? { supplierId: r.supplier?.id ?? null, supplier: r.supplier?.name ?? "No supplier set", items: 0, estCost: 0 }; s.items++; s.estCost = round2(s.estCost + r.estCost); bySupplier.set(k, s); }
    return { requests: reqs.map((r) => ({ id: r.id, number: r.number, labId: r.labId, branch: lab.get(r.labId) ?? "?" })), pendingApproval: pending, items: rows, bySupplier: [...bySupplier.values()], estTotal: round2(rows.reduce((a, r) => a + r.estCost, 0)), note: "Estimated costs use the last price paid, else the weighted average; the buyer sets the real price on each purchase order." };
  }

  /**
   * Turns approved requests into draft purchase orders, one per supplier, all in one transaction: either every line is on a purchase order and the requests are ORDERED, or nothing changes.
   * An item with no preferred supplier stops the whole run (422) so nothing is silently left out. Goods are received by the existing receiving flow at `labId` (head office store); sharing stock out to branches uses the existing transfers.
   */
  async orderApproved(u: AuthUser, b: { requestIds?: string[]; labId?: string }) {
    await this.assertEnabled(u.orgId);
    const receivingLab = await resolveLabId(this.prisma, u, b.labId);
    const reqs = await this.prisma.procurementRequest.findMany({ where: { orgId: u.orgId, ...this.scope(u), status: "APPROVED", ...(b.requestIds ? { id: { in: b.requestIds } } : {}) }, include: { lines: true }, orderBy: { createdAt: "asc" } });
    if (b.requestIds && reqs.length !== new Set(b.requestIds).size) throw new ConflictException({ code: "REQUESTS_NOT_APPROVED", message: "every listed request must exist, be approved and not be ordered yet" });
    if (!reqs.length) throw new BadRequestException({ code: "NOTHING_TO_ORDER" });
    const merged = consolidate(reqs.map((r) => ({ id: r.id, number: r.number, labId: r.labId, status: r.status, lines: r.lines.map((l) => ({ itemId: l.itemId, qty: D(l.qty) })) })));
    const items = await this.prisma.inventoryItem.findMany({ where: { orgId: u.orgId, id: { in: merged.map((m) => m.itemId) } } });
    const item = new Map(items.map((i) => [i.id, i]));
    const noSupplier = merged.filter((m) => !item.get(m.itemId)?.supplierId).map((m) => item.get(m.itemId)?.code ?? m.itemId);
    if (noSupplier.length) throw new UnprocessableEntityException({ code: "ITEM_HAS_NO_SUPPLIER", items: noSupplier });
    const bySupplier = new Map<string, typeof merged>();
    for (const m of merged) { const s = item.get(m.itemId)!.supplierId!; bySupplier.set(s, [...(bySupplier.get(s) ?? []), m]); }
    const numbers = reqs.map((r) => r.number).join(", ");
    return this.prisma.$transaction(async (tx) => {
      const claim = await tx.procurementRequest.updateMany({ where: { id: { in: reqs.map((r) => r.id) }, orgId: u.orgId, status: "APPROVED" }, data: { status: "ORDERED" } });
      if (claim.count !== reqs.length) throw new ConflictException({ code: "REQUESTS_NOT_APPROVED" });
      const pos: { id: string; number: string; supplierId: string; total: number; lines: number }[] = [];
      for (const [supplierId, lines] of bySupplier) {
        const po = (await this.inventory.createPo(u, { labId: receivingLab, supplierId, notes: `Central procurement: ${numbers}`.slice(0, 500), lines: lines.map((m) => { const i = item.get(m.itemId)!; return { itemId: m.itemId, qty: m.totalQty, unitCost: estimateUnitCost({ lastUnitCost: i.lastUnitCost ? D(i.lastUnitCost) : null, avgUnitCost: D(i.avgUnitCost) }) }; }) }, tx)) as { id: string; number: string; total: number };
        await tx.procurementRequestLine.updateMany({ where: { orgId: u.orgId, requestId: { in: reqs.map((r) => r.id) }, itemId: { in: lines.map((m) => m.itemId) } }, data: { purchaseOrderId: po.id } });
        pos.push({ id: po.id, number: po.number, supplierId, total: po.total, lines: lines.length });
      }
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "procurement.order", entityType: "ProcurementRequest", entityId: reqs[0]!.id, meta: { requests: reqs.length, purchaseOrders: pos.length } }, tx);
      return { requests: reqs.map((r) => r.number), purchaseOrders: pos, note: "Draft purchase orders: review prices, then send them from the inventory screens." };
    });
  }
}
