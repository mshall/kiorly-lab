import { HttpException, Inject, Injectable } from "@nestjs/common";
import {
  SUPPLIER_LINK_TTL_DAYS, newSupplierLinkId, parseSupplierLink, signSupplierLink, supplierLinkExpiry, validateSupplierOrderResponse, validateSupplierOrderView, verifySupplierLink,
} from "@kiorex/contracts";
import { Prisma, type SupplierOrderLink, type SupplierOrderResponse } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { MessagingAdapter } from "../../adapters/messaging.adapter";
import { appConfig } from "../../config/app-config";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { PrismaService } from "../../prisma/prisma.service";

export const SUPPLIER_LINK_FLAG = "lab.supplier_order_link";
const DEV_SECRET = "dev-only-lab-supplier-link-secret";
type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;
export interface SupplierAnswer { idempotencyKey: string; action: "ACCEPT" | "DECLINE" | "PROPOSE_CHANGES"; reason?: string; proposedDeliveryDate?: string; lines?: Array<{ lineId: string; quantity: number }> }
type LinkCode = "LINK_INVALID" | "LINK_EXPIRED" | "LINK_REVOKED" | "LINK_USED" | "FEATURE_DISABLED" | "VALIDATION_FAILED";
const STATUS: Record<LinkCode, number> = { LINK_INVALID: 404, LINK_EXPIRED: 410, LINK_REVOKED: 410, LINK_USED: 409, FEATURE_DISABLED: 403, VALIDATION_FAILED: 422 };
const MESSAGE: Record<LinkCode, string> = { LINK_INVALID: "This link is not valid", LINK_EXPIRED: "This link has expired", LINK_REVOKED: "This link was withdrawn or replaced", LINK_USED: "An answer was already recorded for this order", FEATURE_DISABLED: "Order links are not enabled", VALIDATION_FAILED: "The answer is not valid" };
const linkError = (code: LinkCode, details?: unknown) => new HttpException({ code, message: MESSAGE[code], ...(details ? { details } : {}) }, STATUS[code]);
const fail = (code: string, message: string, status: number, extra: Record<string, unknown> = {}) => new HttpException({ code, message, ...extra }, status);
const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : undefined);
const money = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v).toFixed(2);
const whole = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v).isInteger();

/**
 * Supplier order link for Lab procurement (contracts 1.45.0, the 1.43.0 link; flag lab.supplier_order_link, launch-locked OFF). Pharmacy's design
 * (kiorly-pharmacy 70c3e1f), adapted to the Lab:
 * - a SENT (or partly received) purchase order gets a signed, expiring link (default 7 days) to a read-only page with business data only;
 * - the Lab orders in decimal quantities, the contract in whole numbers: a link is issued ONLY when every line is a whole number of units, otherwise
 *   SUPPLIER_LINK_FRACTIONAL_QUANTITY (no rounding, never a silent change of an order);
 * - the supplier answers once (unique answer per link; the same idempotencyKey replays the first answer; another answer is LINK_USED, audited outside the
 *   rolled-back transaction); a change proposal waits for a person with po.approve;
 * - the message goes through the Lab messaging seam (purpose SUPPLIER_ORDER, recipient kind SUPPLIER; the Kiorex hub when lab.comms_via_hub is on);
 * - the token is never stored or logged: only its link id is a row key; the stored message copy is redacted.
 */
@Injectable()
export class SupplierLinkService {
  /** Test seam: the clock used for expiry. */
  static now: () => Date = () => new Date();
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
    @Inject(MessagingAdapter) private readonly messaging: MessagingAdapter,
  ) {}

  /** Current and previous secret (rotation). Production without a secret fails closed: no link is issued and none verifies. */
  secrets(env: NodeJS.ProcessEnv = process.env): string[] {
    const cur = env.SUPPLIER_LINK_SECRET?.trim() || (env.NODE_ENV === "production" ? "" : DEV_SECRET);
    return [cur, env.SUPPLIER_LINK_SECRET_PREVIOUS?.trim() ?? ""].filter(Boolean);
  }
  async enabled(orgId: string): Promise<boolean> {
    const t = await this.prisma.tenant.findUnique({ where: { id: orgId }, select: { marketCode: true } });
    return !!t && this.flags.evaluate(SUPPLIER_LINK_FLAG, { orgId, market: t.marketCode }).enabled;
  }
  private rec(db: Db, orgId: string, actorId: string | null, action: string, entityId: string, meta: Record<string, unknown>) {
    return this.audit.record({ orgId, actorId, action, entityType: "SupplierOrderLink", entityId, meta }, db as Tx);
  }

  // ------------------------------------------------------------------ buyer side
  /** Issue (or reissue: earlier active links answer LINK_REVOKED from now on) and send the link to the supplier. */
  async issue(u: AuthUser, poId: string, via?: "WHATSAPP" | "EMAIL") {
    if (!(await this.enabled(u.orgId))) throw linkError("FEATURE_DISABLED");
    const secret = this.secrets()[0];
    if (!secret) throw fail("NOT_CONFIGURED", "SUPPLIER_LINK_SECRET is not set", 503);
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id: poId, orgId: u.orgId }, include: { supplier: true, lines: true } });
    if (!po) throw fail("PO_NOT_FOUND", "Purchase order not found", 404);
    if (po.status !== "SENT" && po.status !== "PARTIAL") throw fail("PO_NOT_SENT", `Purchase order is ${po.status}`, 409);
    const fractional = po.lines.filter((l) => !whole(l.qtyOrdered)).map((l) => l.id);
    if (fractional.length) throw fail("SUPPLIER_LINK_FRACTIONAL_QUANTITY", "Every line must be a whole number of units to send an order link; change the order or contact the supplier directly", 409, { lineIds: fractional });
    const channel = via ?? (po.supplier.email ? "EMAIL" : "WHATSAPP");
    const recipient = channel === "WHATSAPP" ? po.supplier.phone : po.supplier.email;
    if (!recipient) throw fail("NO_CONTACT", `Supplier has no ${channel === "WHATSAPP" ? "phone" : "e-mail"}`, 409);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId }, select: { name: true } });
    const ttl = SUPPLIER_LINK_TTL_DAYS.default; // the contract default (7 days); the Lab has no per-organisation override
    const linkId = newSupplierLinkId();
    const expiresAt = supplierLinkExpiry(SupplierLinkService.now(), ttl);
    const replaced = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${po.id} FOR UPDATE`;
      const active = await tx.supplierOrderLink.findMany({ where: { orgId: u.orgId, purchaseOrderId: po.id, status: "ACTIVE" }, select: { id: true } });
      await tx.supplierOrderLink.create({ data: { id: linkId, orgId: u.orgId, purchaseOrderId: po.id, expiresAt, createdBy: u.staffId, sentVia: channel } });
      if (active.length) await tx.supplierOrderLink.updateMany({ where: { id: { in: active.map((a) => a.id) } }, data: { status: "REVOKED", revokedAt: new Date(), revokedBy: u.staffId, revokeReason: "REISSUED", replacedById: linkId } });
      await this.rec(tx, u.orgId, u.staffId, active.length ? "supplier_link.reissue" : "supplier_link.issue", linkId, { purchaseOrderId: po.id, expiresAt: expiresAt.toISOString(), via: channel, replaced: active.map((a) => a.id) });
      return active.length;
    });
    const token = signSupplierLink({ secret, linkId, orgId: u.orgId, documentRef: po.id, expiresAt });
    const url = `${appConfig.publicBaseUrl()}/supplier-orders/${token}`;
    const n = await this.messaging.send({
      orgId: u.orgId, channel, purpose: "SUPPLIER_ORDER", recipientRef: recipient, templateId: "TODO_NEEDS_HUMAN_SUPPLIER_ORDER", recipientKind: "SUPPLIER",
      params: { reference: po.number, org: tenant.name, link: url, until: isoDate(expiresAt)! }, hubVariables: { reference: po.number.slice(0, 40), link: token, ...(po.expectedAt ? { date: isoDate(po.expectedAt)! } : {}) },
      relatedType: "PurchaseOrder", relatedId: po.id,
    });
    // the stored message copy never keeps a usable link (the supplier has it; staff reissue instead of copying it)
    await this.prisma.notificationAttempt.update({ where: { id: n.id }, data: { params: { reference: po.number, org: tenant.name, link: "[link]", until: isoDate(expiresAt)! } } }).catch(() => undefined);
    return { linkId, expiresAt, via: channel, replaced, notificationId: n.id, delivery: n.status };
  }

  async revoke(u: AuthUser, poId: string, reason: string) {
    const n = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.supplierOrderLink.findMany({ where: { orgId: u.orgId, purchaseOrderId: poId, status: { in: ["ACTIVE", "RESPONDED"] } }, select: { id: true } });
      if (!rows.length) return 0;
      await tx.supplierOrderLink.updateMany({ where: { id: { in: rows.map((x) => x.id) } }, data: { status: "REVOKED", revokedAt: new Date(), revokedBy: u.staffId, revokeReason: reason.slice(0, 200) } });
      for (const x of rows) await this.rec(tx, u.orgId, u.staffId, "supplier_link.revoke", x.id, { purchaseOrderId: poId, reason: reason.slice(0, 200) });
      return rows.length;
    });
    return { revoked: n };
  }

  /** A cancelled order's links stop at once (called by InventoryService on cancel). */
  async revokeForCancelledPo(orgId: string, poId: string, actorId: string | null) {
    const rows = await this.prisma.supplierOrderLink.findMany({ where: { orgId, purchaseOrderId: poId, status: { in: ["ACTIVE", "RESPONDED"] } }, select: { id: true } });
    if (!rows.length) return;
    await this.prisma.supplierOrderLink.updateMany({ where: { id: { in: rows.map((x) => x.id) } }, data: { status: "REVOKED", revokedAt: new Date(), revokedBy: actorId, revokeReason: "PO_CANCELLED" } });
    for (const x of rows) await this.rec(this.prisma, orgId, actorId, "supplier_link.revoke", x.id, { purchaseOrderId: poId, reason: "PO_CANCELLED" });
  }

  async status(orgId: string, poId: string) {
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id: poId, orgId }, select: { id: true, supplierStatus: true, lines: { select: { qtyOrdered: true } } } });
    if (!po) throw fail("PO_NOT_FOUND", "Purchase order not found", 404);
    const [links, responses] = await Promise.all([
      this.prisma.supplierOrderLink.findMany({ where: { orgId, purchaseOrderId: poId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, status: true, expiresAt: true, createdAt: true, sentVia: true, revokedAt: true, revokeReason: true, replacedById: true, viewCount: true, firstViewedAt: true, lastViewedAt: true } }),
      this.prisma.supplierOrderResponse.findMany({ where: { orgId, purchaseOrderId: poId }, orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
    return { purchaseOrderId: poId, supplierStatus: po.supplierStatus, enabled: await this.enabled(orgId), wholeUnits: po.lines.every((l) => whole(l.qtyOrdered)), links, responses: responses.map((r) => this.responseView(r, true)) };
  }

  /** A person with po.approve approves or rejects a PROPOSE_CHANGES answer. Approval applies the quantities and the date. The same decision again is a no-op. */
  async decide(u: AuthUser, responseId: string, decision: "APPROVE" | "REJECT", reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SupplierOrderResponse" WHERE id = ${responseId} AND "orgId" = ${u.orgId} FOR UPDATE`;
      const r = await tx.supplierOrderResponse.findFirst({ where: { id: responseId, orgId: u.orgId } });
      if (!r) throw fail("RESPONSE_NOT_FOUND", "Supplier answer not found", 404);
      if (r.action !== "PROPOSE_CHANGES") throw fail("NOT_A_PROPOSAL", "Only a change proposal needs a decision", 409);
      const target = decision === "APPROVE" ? "APPROVED" : "REJECTED";
      if (r.decision === target) return { ...this.responseView(r, true), replayed: true };
      if (r.decision !== "PENDING") throw fail("ALREADY_DECIDED", `The proposal was already ${r.decision}`, 409);
      if (target === "APPROVED") {
        const po = await tx.purchaseOrder.findFirstOrThrow({ where: { id: r.purchaseOrderId, orgId: u.orgId }, include: { lines: true } });
        if (po.status !== "SENT" && po.status !== "PARTIAL") throw fail("PO_NOT_OPEN", `Purchase order is ${po.status}`, 409);
        for (const l of (r.proposedLines as Array<{ lineId: string; quantity: number }> | null) ?? []) {
          const line = po.lines.find((x) => x.id === l.lineId)!;
          if (new Prisma.Decimal(l.quantity).lessThan(line.qtyReceived)) throw fail("BELOW_RECEIVED", "A proposed quantity is below what was already received", 409);
          await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { qtyOrdered: l.quantity } });
        }
        const lines = await tx.purchaseOrderLine.findMany({ where: { poId: po.id } });
        const total = lines.reduce((a, l) => a.plus(new Prisma.Decimal(l.unitCost).mul(l.qtyOrdered)), new Prisma.Decimal(0));
        await tx.purchaseOrder.update({ where: { id: po.id }, data: { total: total.toDecimalPlaces(2), supplierStatus: "CHANGES_APPROVED", ...(r.proposedDeliveryDate ? { expectedAt: r.proposedDeliveryDate } : {}) } });
      } else {
        await tx.purchaseOrder.update({ where: { id: r.purchaseOrderId }, data: { supplierStatus: "CHANGES_REJECTED" } });
      }
      const upd = await tx.supplierOrderResponse.update({ where: { id: r.id }, data: { decision: target, decidedBy: u.staffId, decidedAt: new Date(), decisionReason: reason?.slice(0, 500) ?? null } });
      await this.rec(tx, u.orgId, u.staffId, `supplier_link.proposal_${target.toLowerCase()}`, r.linkId, { purchaseOrderId: r.purchaseOrderId, responseId: r.id, reason: reason?.slice(0, 200) ?? null });
      return { ...this.responseView(upd, true), replayed: false };
    });
  }

  // ------------------------------------------------------------------ supplier side (public, token only)
  /** Token to link row, or a link error. Order: format, row, signature, flag, revocation, expiry. Never logs the token. */
  private async resolve(token: string, db: Db = this.prisma): Promise<SupplierOrderLink> {
    const p = parseSupplierLink(token);
    if (!p) throw linkError("LINK_INVALID");
    const link = await db.supplierOrderLink.findUnique({ where: { id: p.linkId } });
    if (!link) throw linkError("LINK_INVALID");
    const v = verifySupplierLink({ token, secrets: this.secrets(), linkId: link.id, orgId: link.orgId, documentRef: link.purchaseOrderId, expiresAt: link.expiresAt, now: SupplierLinkService.now() });
    if (!v.ok && v.code === "LINK_INVALID") throw linkError("LINK_INVALID");
    if (!(await this.enabled(link.orgId))) throw linkError("FEATURE_DISABLED");
    if (link.status === "REVOKED") throw linkError("LINK_REVOKED");
    if (!v.ok) throw linkError("LINK_EXPIRED");
    return link;
  }

  private responseView(r: SupplierOrderResponse, internal = false) {
    return {
      ...(internal ? { id: r.id } : {}),
      action: r.action as SupplierAnswer["action"], at: r.createdAt.toISOString(),
      ...(r.reason ? { reason: r.reason } : {}),
      ...(r.proposedDeliveryDate ? { proposedDeliveryDate: isoDate(r.proposedDeliveryDate)! } : {}),
      ...(r.proposedLines ? { lines: r.proposedLines as Array<{ lineId: string; quantity: number }> } : {}),
      ...(r.decision ? { decision: r.decision as "PENDING" | "APPROVED" | "REJECTED" } : {}),
      ...(internal ? { decidedAt: r.decidedAt, decisionReason: r.decisionReason } : {}),
    };
  }

  /** The order page: contract-validated (business data only; fail closed if anything else would leave). Each view is audited and counted. */
  async view(token: string) {
    const link = await this.resolve(token);
    const po = await this.prisma.purchaseOrder.findFirstOrThrow({ where: { id: link.purchaseOrderId, orgId: link.orgId }, include: { lines: { include: { item: { select: { code: true, name: true, unit: true } } } } } });
    const [tenant, lab, answer] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: link.orgId }, select: { name: true, currency: true } }),
      this.prisma.lab.findUniqueOrThrow({ where: { id: po.labId }, select: { name: true, address: true } }),
      this.prisma.supplierOrderResponse.findUnique({ where: { linkId: link.id } }),
    ]);
    const body = {
      reference: po.number.slice(0, 40), documentKind: "PURCHASE_ORDER", buyer: { name: tenant.name.slice(0, 120) },
      linkStatus: answer ? "RESPONDED" : "ACTIVE", expiresAt: link.expiresAt.toISOString(), issuedAt: link.createdAt.toISOString(),
      requestedDeliveryDate: isoDate(po.expectedAt) ?? null,
      deliveryAddress: { name: lab.name.slice(0, 120), ...(lab.address ? { line1: lab.address.slice(0, 200) } : {}) },
      currency: tenant.currency, total: money(po.total),
      // whole units only (checked at issue); a line changed to a fraction after issue fails the contract check below and the page is refused, never rounded
      lines: po.lines.map((l) => ({ lineId: l.id, description: `${l.item.name} (${l.item.code})`.slice(0, 200), quantity: Number(new Prisma.Decimal(l.qtyOrdered).toString()), unit: l.item.unit.slice(0, 32), unitPrice: money(l.unitCost) })),
      ...(answer ? { response: this.responseView(answer) } : {}),
    };
    const check = validateSupplierOrderView(body);
    if (!check.valid) throw fail("VIEW_CONTRACT_VIOLATION", "The order page does not match the contract", 500, { errors: check.errors });
    const now = new Date();
    await this.prisma.supplierOrderLink.update({ where: { id: link.id }, data: { viewCount: { increment: 1 }, lastViewedAt: now, ...(link.firstViewedAt ? {} : { firstViewedAt: now }) } });
    await this.rec(this.prisma, link.orgId, null, "supplier_link.view", link.id, { purchaseOrderId: po.id, n: link.viewCount + 1 });
    return body;
  }

  /** The supplier's one answer. Same idempotencyKey = the first answer again (DUPLICATE); any other answer after it = LINK_USED (audited outside the transaction). */
  async respond(token: string, body: unknown) {
    const check = validateSupplierOrderResponse(body);
    if (!check.valid) { await this.resolve(token); throw linkError("VALIDATION_FAILED", check.errors); }
    const a = body as SupplierAnswer;
    const reuse = async (orgId: string, linkId: string, purchaseOrderId: string) => {
      await this.rec(this.prisma, orgId, null, "supplier_link.reuse_refused", linkId, { purchaseOrderId, action: a.action });
      throw linkError("LINK_USED");
    };
    let out: { status: "RECORDED" | "DUPLICATE"; response: ReturnType<SupplierLinkService["responseView"]> } | { used: { orgId: string; linkId: string; purchaseOrderId: string } };
    try {
      out = await this.prisma.$transaction(async (tx) => {
        const link0 = await this.resolve(token, tx);
        await tx.$queryRaw`SELECT id FROM "SupplierOrderLink" WHERE id = ${link0.id} FOR UPDATE`;
        const link = await tx.supplierOrderLink.findUniqueOrThrow({ where: { id: link0.id } });
        if (link.status === "REVOKED") throw linkError("LINK_REVOKED");
        const prior = await tx.supplierOrderResponse.findUnique({ where: { linkId: link.id } });
        if (prior) return prior.idempotencyKey === a.idempotencyKey ? { status: "DUPLICATE" as const, response: this.responseView(prior) } : { used: { orgId: link.orgId, linkId: link.id, purchaseOrderId: link.purchaseOrderId } };
        const po = await tx.purchaseOrder.findFirstOrThrow({ where: { id: link.purchaseOrderId, orgId: link.orgId }, include: { lines: { select: { id: true } } } });
        if (po.status === "CANCELLED") throw linkError("LINK_REVOKED");
        const ids = new Set(po.lines.map((l) => l.id));
        const lines = a.lines ?? [];
        if (lines.some((l) => !ids.has(l.lineId)) || new Set(lines.map((l) => l.lineId)).size !== lines.length) throw linkError("VALIDATION_FAILED", ["/lines lineId not on this order or repeated"]);
        const r = await tx.supplierOrderResponse.create({ data: {
          orgId: link.orgId, linkId: link.id, purchaseOrderId: po.id, action: a.action, reason: a.reason ?? null, idempotencyKey: a.idempotencyKey,
          proposedDeliveryDate: a.proposedDeliveryDate ? new Date(`${a.proposedDeliveryDate}T00:00:00Z`) : null, proposedLines: lines.length ? (lines as Prisma.InputJsonValue) : Prisma.DbNull,
          decision: a.action === "PROPOSE_CHANGES" ? "PENDING" : null,
        } });
        await tx.supplierOrderLink.update({ where: { id: link.id }, data: { status: "RESPONDED" } });
        await tx.purchaseOrder.update({ where: { id: po.id }, data: { supplierStatus: a.action === "ACCEPT" ? "ACCEPTED" : a.action === "DECLINE" ? "DECLINED" : "CHANGES_PROPOSED" } });
        await this.rec(tx, link.orgId, null, `supplier_link.${a.action.toLowerCase()}`, link.id, { purchaseOrderId: po.id, responseId: r.id, lines: lines.length, date: a.proposedDeliveryDate ?? null });
        return { status: "RECORDED" as const, response: this.responseView(r) };
      });
    } catch (e) {
      // a parallel first answer lost the unique race: answer as the winner would (replay or LINK_USED)
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const prior = await this.prisma.supplierOrderResponse.findUnique({ where: { linkId: parseSupplierLink(token)!.linkId } });
        if (prior?.idempotencyKey === a.idempotencyKey) return { status: "DUPLICATE" as const, response: this.responseView(prior) };
        if (prior) return reuse(prior.orgId, prior.linkId, prior.purchaseOrderId);
      }
      throw e;
    }
    if ("used" in out) return reuse(out.used.orgId, out.used.linkId, out.used.purchaseOrderId);
    return out;
  }
}
