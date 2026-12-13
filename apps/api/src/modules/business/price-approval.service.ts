import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { makerChecker } from "@kiorly/engines";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../audit/audit.service";
import { KERNEL_PRICE_BOOK, type PriceBookPort } from "../../kernel-adapter/ports";
import type { AuthUser } from "../../auth/auth.types";
import { D } from "../../common/db";

export interface PriceChange { testId?: string; packageId?: string; amount: number }

/**
 * E24 price-list approval (Lab adapter). Per-organisation policy, OFF by default: while off, `PUT price-lists/:id/prices` writes the price as before.
 * While on, the same route only parks a request; a DIFFERENT person holding price.approve applies it (decision: @kiorly/engines makerChecker). Storage and routing only.
 */
@Injectable()
export class PriceApprovalService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(KERNEL_PRICE_BOOK) private readonly prices: PriceBookPort) {}

  async required(orgId: string): Promise<boolean> { return (await this.prisma.priceApprovalPolicy.findUnique({ where: { orgId } }))?.enabled ?? false; }
  async policy(orgId: string) { return { enabled: await this.required(orgId) }; }
  async setPolicy(u: AuthUser, enabled: boolean) {
    await this.prisma.priceApprovalPolicy.upsert({ where: { orgId: u.orgId }, create: { orgId: u.orgId, enabled, updatedBy: u.staffId }, update: { enabled, updatedBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "price.approval_policy", entityType: "PriceApprovalPolicy", entityId: u.orgId, meta: { enabled } });
    return { enabled };
  }

  async park(u: AuthUser, priceListId: string, b: PriceChange) {
    const r = await this.prisma.priceChangeRequest.create({ data: { orgId: u.orgId, priceListId, testId: b.testId ?? null, packageId: b.packageId ?? null, amount: b.amount, requestedBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "price.change_requested", entityType: "PriceChangeRequest", entityId: r.id, meta: { priceListId } });
    return { pendingApproval: true as const, requestId: r.id, state: r.state };
  }

  async list(orgId: string, q: { state?: string }) {
    const rows = await this.prisma.priceChangeRequest.findMany({ where: { orgId, ...(q.state ? { state: q.state } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
    return rows.map((r) => ({ ...r, amount: D(r.amount) }));
  }

  async approve(u: AuthUser, id: string) {
    const r = await this.prisma.priceChangeRequest.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "PRICE_REQUEST_NOT_FOUND" });
    const v = makerChecker.decideMakerChecker({ state: r.state, makerId: r.requestedBy }, { id: u.staffId, qualified: true }, "PENDING");
    if (!v.ok) {
      if (v.code === "MAKER_CANNOT_CHECK") throw new ForbiddenException({ code: "REQUESTER_CANNOT_APPROVE", message: "The person who requested a price change cannot approve it" });
      throw new ConflictException({ code: "PRICE_REQUEST_NOT_PENDING", message: `Request is ${r.state}` });
    }
    return this.prisma.$transaction(async (tx) => {
      const won = await tx.priceChangeRequest.updateMany({ where: { id, state: "PENDING" }, data: { state: "APPROVED", decidedBy: u.staffId, decidedAt: new Date() } });
      if (won.count !== 1) throw new ConflictException({ code: "PRICE_REQUEST_NOT_PENDING", message: "Already decided" });
      const applied = await this.prices.set({ orgId: u.orgId, priceListId: r.priceListId, testId: r.testId ?? undefined, packageId: r.packageId ?? undefined, amount: Number(r.amount), actorId: u.staffId }, tx);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "price.change_approved", entityType: "PriceChangeRequest", entityId: id, meta: { priceListId: r.priceListId, version: applied.version, requestedBy: r.requestedBy } }, tx);
      return { id, state: "APPROVED", version: applied.version };
    });
  }

  async reject(u: AuthUser, id: string) {
    const r = await this.prisma.priceChangeRequest.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "PRICE_REQUEST_NOT_FOUND" });
    const done = await this.prisma.priceChangeRequest.updateMany({ where: { id, state: "PENDING" }, data: { state: "REJECTED", decidedBy: u.staffId, decidedAt: new Date() } });
    if (done.count !== 1) throw new ConflictException({ code: "PRICE_REQUEST_NOT_PENDING", message: `Request is ${r.state}` });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "price.change_rejected", entityType: "PriceChangeRequest", entityId: id });
    return { id, state: "REJECTED" };
  }
}
