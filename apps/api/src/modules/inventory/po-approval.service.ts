import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { makerChecker, procurement } from "@kiorly/engines";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth.types";

/** Same shape as @kiorly/engines procurement.Tier: the decision itself (how many approvers a total needs) is the engine's `requiredApprovals`. */
export type Tier = procurement.Tier;
const OPEN = Number.MAX_SAFE_INTEGER;
export const DEFAULT_TIERS: Tier[] = procurement.DEFAULT_TIERS;
const minor = (total: unknown): number => Math.round(Number(total) * 100);

/** Storage-side checks only: the engine owns the tier decision. */
export function validateTiers(tiers: unknown): string[] {
  if (!Array.isArray(tiers) || !tiers.length) return ["tiers must be a non-empty list"];
  const errs: string[] = []; let prev = 0;
  tiers.forEach((t: Tier, i) => {
    if (!Number.isInteger(t?.approvers) || t.approvers < 1 || t.approvers > 5) errs.push(`tier ${i + 1}: approvers must be a whole number from 1 to 5`);
    if (i === tiers.length - 1) { if (t?.upToMinor !== OPEN) errs.push("the last tier must be open-ended (upToMinor = 9007199254740991)"); return; }
    if (!Number.isInteger(t?.upToMinor) || t.upToMinor <= prev) errs.push(`tier ${i + 1}: upToMinor must be a whole number above the previous tier`); else prev = t.upToMinor;
  });
  return errs;
}

/**
 * E27 purchase-order approval tiers (Lab adapter). Off until an organisation turns it on; then a PO cannot be SENT to the supplier before the number of
 * different people the engine requires for its total have approved it, and its creator never counts (makerChecker). Storage and routing only.
 */
@Injectable()
export class PoApprovalService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  async getPolicy(orgId: string): Promise<{ enabled: boolean; tiers: Tier[] }> {
    const row = await this.prisma.poApprovalPolicy.findUnique({ where: { orgId } });
    return { enabled: row?.enabled ?? false, tiers: (row?.tiers as unknown as Tier[] | undefined) ?? DEFAULT_TIERS };
  }

  async setPolicy(u: AuthUser, input: { enabled: boolean; tiers?: Tier[] }) {
    const tiers = input.tiers ?? (await this.getPolicy(u.orgId)).tiers;
    const errs = validateTiers(tiers);
    if (errs.length) throw new BadRequestException({ code: "INVALID_TIERS", message: errs.join("; ") });
    await this.prisma.poApprovalPolicy.upsert({ where: { orgId: u.orgId }, create: { orgId: u.orgId, enabled: input.enabled, tiers: tiers as never, updatedBy: u.staffId }, update: { enabled: input.enabled, tiers: tiers as never, updatedBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "po.approval_policy", entityType: "PoApprovalPolicy", entityId: u.orgId, meta: { enabled: input.enabled, tiers: tiers.length } });
    return { enabled: input.enabled, tiers };
  }

  async status(orgId: string, poId: string) {
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id: poId, orgId } });
    if (!po) throw new NotFoundException({ code: "PO_NOT_FOUND" });
    const [policy, approvals] = await Promise.all([this.getPolicy(orgId), this.prisma.purchaseOrderApproval.findMany({ where: { orgId, purchaseOrderId: poId }, orderBy: { approvedAt: "asc" } })]);
    const required = procurement.requiredApprovals(minor(po.total), policy.tiers);
    return { policyEnabled: policy.enabled, total: Number(po.total), required, approved: approvals.length, remaining: Math.max(0, required - approvals.length), satisfied: approvals.length >= required, approvals: approvals.map((a) => ({ approverId: a.approverId, approvedAt: a.approvedAt })) };
  }

  async approve(u: AuthUser, poId: string) {
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id: poId, orgId: u.orgId } });
    if (!po) throw new NotFoundException({ code: "PO_NOT_FOUND" });
    const v = makerChecker.decideMakerChecker({ state: po.status, makerId: po.createdBy }, { id: u.staffId, qualified: true }, "DRAFT");
    if (!v.ok) {
      if (v.code === "MAKER_CANNOT_CHECK") throw new ForbiddenException({ code: "REQUESTER_CANNOT_APPROVE", message: "The person who created a purchase order cannot approve it" });
      throw new ConflictException({ code: "PO_NOT_DRAFT", message: `Purchase order is ${po.status}` });
    }
    try { await this.prisma.purchaseOrderApproval.create({ data: { orgId: u.orgId, purchaseOrderId: poId, approverId: u.staffId } }); }
    catch (e) { if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "ALREADY_APPROVED", message: "You already approved this purchase order" }); throw e; }
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "po.approve", entityType: "PurchaseOrder", entityId: poId });
    return this.status(u.orgId, poId);
  }

  /** Called before a PO is sent to the supplier. A no-op while the policy is off, so existing organisations behave exactly as before. */
  async assertSendable(orgId: string, po: { id: string; total: unknown }): Promise<void> {
    const policy = await this.getPolicy(orgId);
    if (!policy.enabled) return;
    const have = await this.prisma.purchaseOrderApproval.count({ where: { orgId, purchaseOrderId: po.id } });
    const need = procurement.requiredApprovals(minor(po.total), policy.tiers);
    if (have < need) throw new ConflictException({ code: "PO_APPROVAL_REQUIRED", message: `This purchase order needs ${need} approval(s); it has ${have}`, required: need, approved: have });
  }
}
