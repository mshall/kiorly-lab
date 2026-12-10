import { BadRequestException } from "@nestjs/common";
import type { PrismaService } from "../../prisma/prisma.service";

type Ref = { sourceType: string; sourceId: string };

/** Evidence and measurement sources must be records of this laboratory: a typed identifier alone proves nothing. */
export async function assertSources(prisma: PrismaService, orgId: string, refs: readonly Ref[]): Promise<void> {
  const where = (id: string) => ({ where: { id, orgId } });
  const find: Record<string, (id: string) => Promise<number>> = {
    invoice: (id) => prisma.invoice.count(where(id)),
    invoice_payer_share: (id) => prisma.invoice.count(where(id)),
    payment: (id) => prisma.payment.count(where(id)),
    refund: (id) => prisma.refund.count(where(id)),
    expense: (id) => prisma.expense.count(where(id)),
    stock_movement: (id) => prisma.stockMovement.count(where(id)),
    send_out_cost: (id) => prisma.sendOutCost.count(where(id)),
    insurance_claim: (id) => prisma.insuranceClaim.count({ where: { orgId, claimId: id } }),
    order_item: (id) => prisma.orderItem.count({ where: { id, order: { orgId } } }),
  };
  for (const r of refs) {
    const count = Object.prototype.hasOwnProperty.call(find, r.sourceType) ? await find[r.sourceType]!(r.sourceId) : 0;
    if (!count) throw new BadRequestException({ code: "EVIDENCE_NOT_FOUND", sourceType: r.sourceType });
  }
}
