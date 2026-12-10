import { ConflictException } from "@nestjs/common";
import { localDay } from "../../common/business-time";
import type { PrismaService } from "../../prisma/prisma.service";

type Db = Pick<PrismaService, "$queryRaw">;

/** ADR-113 cut-over (first day of a month), or null while the accrual model is not in use for the organisation. */
export async function accountingCutover(db: Db, orgId: string): Promise<string | null> {
  const [row] = await db.$queryRaw<Array<{ starts_on: string }>>`select to_char(starts_on, 'YYYY-MM-DD') as starts_on from accounting_cutover where org_id = ${orgId}`;
  return row?.starts_on ?? null;
}

/**
 * From the cut-over, every refund needs an approved request from a different person, whatever the amount. Returns the request to mark as used,
 * or null while no cut-over applies.
 */
export async function approvedRefundRequest(db: Db, orgId: string, paymentId: string, amount: number, now = new Date()): Promise<string | null> {
  const from = await accountingCutover(db, orgId);
  if (!from || localDay(now, "Africa/Cairo") < from) return null;
  const [row] = await db.$queryRaw<Array<{ id: string }>>`select id from refund_request where org_id = ${orgId} and payment_id = ${paymentId} and amount = ${amount.toFixed(2)}::numeric and approved_by is not null and refund_id is null order by created_at limit 1 for update`;
  if (!row) throw new ConflictException({ code: "REFUND_NEEDS_APPROVAL", message: "ask for the refund and have a different person approve it" });
  return row.id;
}
