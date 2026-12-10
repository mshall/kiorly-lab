import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import { localDay, marketTimeZone } from "../../common/business-time";
import { D, round2 } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { BillingService } from "./billing.service";
import { PayLinksService } from "./paylinks.service";
import { accountingCutover } from "./cutover";
import { buildJournal, type Billed } from "./posting";

const minor = (v: unknown) => Math.round(D(v as never) * 100);

@Injectable()
export class LabAccountingService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(BillingService) private readonly billing: BillingService, @Inject(PayLinksService) private readonly payLinks: PayLinksService) {}

  async requestRefund(u: AuthUser, paymentId: string, b: { amount?: number; reason: string }) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, orgId: u.orgId, ...(u.labIds.length ? { labId: { in: u.labIds } } : {}) } });
    if (!p) throw new NotFoundException({ code: "PAYMENT_NOT_FOUND" });
    const left = round2(D(p.amount) - D(p.refundedAmount)), amount = round2(b.amount ?? left);
    if (!(amount > 0) || amount > left) throw new BadRequestException({ code: "AMOUNT_INVALID", refundable: left });
    const id = randomUUID();
    await this.prisma.$executeRaw`insert into refund_request(org_id,id,payment_id,amount,reason,requested_by) values (${u.orgId},${id},${p.id},${amount.toFixed(2)}::numeric,${b.reason},${u.staffId})`;
    return { id, paymentId: p.id, amount, status: "PENDING" as const };
  }

  /** Requests not yet paid out. */
  async openRefundRequests(u: AuthUser) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; payment_id: string; amount: unknown; reason: string; requested_by: string; number: string }>>`select r.id, r.payment_id, r.amount, r.reason, r.requested_by, i.number from refund_request r join "Payment" p on p.id = r.payment_id and p."orgId" = r.org_id join "Invoice" i on i.id = p."invoiceId" where r.org_id = ${u.orgId} and r.refund_id is null order by r.created_at limit 200`;
    return rows.map((r) => ({ id: r.id, paymentId: r.payment_id, amount: D(r.amount as never), reason: r.reason, invoice: r.number, mine: r.requested_by === u.staffId }));
  }

  /** Approves and pays out. Calling it again after a failed payout retries; a paid request cannot be paid twice. */
  async approveRefund(u: AuthUser, id: string) {
    const [r] = await this.prisma.$queryRaw<Array<{ payment_id: string; amount: unknown; reason: string; requested_by: string; approved_by: string | null; refund_id: string | null }>>`select payment_id, amount, reason, requested_by, approved_by, refund_id from refund_request where org_id = ${u.orgId} and id = ${id}`;
    if (!r) throw new NotFoundException({ code: "REFUND_REQUEST_NOT_FOUND" });
    if (r.refund_id) throw new ConflictException({ code: "REFUND_ALREADY_PAID" });
    if (r.requested_by === u.staffId) throw new ForbiddenException({ code: "SECOND_PERSON_REQUIRED", message: "the person who asked cannot approve" });
    await this.prisma.$executeRaw`update refund_request set approved_by = ${u.staffId}, approved_at = now() where org_id = ${u.orgId} and id = ${id} and approved_by is null`;
    const amount = D(r.amount as never);
    const link = await this.prisma.payLink.findFirst({ where: { orgId: u.orgId, paymentId: r.payment_id } });
    const result = link ? await this.payLinks.refund(u, link.id, { amount, reason: r.reason }) : await this.billing.refund(u, r.payment_id, { amount, reason: r.reason }, `refund-request:${id}`);
    return { id, status: "APPROVED" as const, result };
  }

  /**
   * ADR-113 journal for a month. Revenue is recognised when the order's report is first released. Off until a cut-over date exists.
   * Invoices without an order (account statements) have no delivery link and are listed, not posted.
   */
  async journal(u: AuthUser, q: { month?: string }) {
    const month = q.month ?? "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException({ code: "PERIOD_INVALID", message: "month is YYYY-MM" });
    if (u.labIds.length) throw new ForbiddenException({ code: "FORBIDDEN", message: "the journal covers the whole organisation" });
    const cutover = await accountingCutover(this.prisma, u.orgId);
    if (!cutover) return { status: "NOT_ENABLED" as const, month };
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    const timeZone = marketTimeZone(tenant.marketCode) ?? "Africa/Cairo";
    const day = (d: Date) => localDay(d, timeZone);
    const [y, m] = month.split("-").map(Number) as [number, number];
    // a day of margin each side; the exact local-day window is applied by the posting map
    const range = { gte: new Date(Date.UTC(y, m - 1, 0)), lt: new Date(Date.UTC(y, m, 2)) };
    const [released, paid, refunded, voided] = await Promise.all([
      this.prisma.releaseRecord.findMany({ where: { orgId: u.orgId, releasedAt: range }, select: { reportVersion: { select: { orderId: true } } } }),
      this.prisma.payment.findMany({ where: { orgId: u.orgId, createdAt: range }, select: { invoiceId: true } }),
      this.prisma.refund.findMany({ where: { orgId: u.orgId, createdAt: range }, select: { invoiceId: true } }),
      this.prisma.auditLog.findMany({ where: { orgId: u.orgId, action: "invoice.void", at: range }, select: { entityId: true } }),
    ]);
    const invoices = await this.prisma.invoice.findMany({
      where: { orgId: u.orgId, status: { not: "DRAFT" }, OR: [{ issuedAt: range }, { orderId: { in: released.map((x) => x.reportVersion.orderId) } }, { id: { in: [...paid.map((x) => x.invoiceId), ...refunded.map((x) => x.invoiceId), ...voided.map((x) => x.entityId)] } }] },
      include: { payments: true },
    });
    const ids = invoices.map((i) => i.id);
    const [releases, refunds, voids, approvals] = await Promise.all([
      this.prisma.releaseRecord.findMany({ where: { orgId: u.orgId, reportVersion: { orderId: { in: invoices.flatMap((i) => (i.orderId ? [i.orderId] : [])) } } }, select: { releasedAt: true, reportVersion: { select: { orderId: true } } }, orderBy: { releasedAt: "asc" } }),
      this.prisma.refund.findMany({ where: { orgId: u.orgId, invoiceId: { in: ids } } }),
      this.prisma.auditLog.findMany({ where: { orgId: u.orgId, action: "invoice.void", entityId: { in: ids } } }),
      this.prisma.$queryRaw<Array<{ refund_id: string; requested_by: string; approved_by: string }>>`select refund_id, requested_by, approved_by from refund_request where org_id = ${u.orgId} and refund_id is not null`,
    ]);
    const firstRelease = new Map<string, Date>();
    for (const r of releases) if (!firstRelease.has(r.reportVersion.orderId)) firstRelease.set(r.reportVersion.orderId, r.releasedAt);
    const account = (method: string) => (method === "CASH" ? ("CASH" as const) : ("BANK" as const));
    const docs: Billed[] = invoices.filter((i) => i.orderId).map((i) => {
      const delivered = firstRelease.get(i.orderId!);
      const voidedAt = voids.find((v) => v.entityId === i.id)?.at;
      return {
        ref: i.id, currency: i.currency, deliveredOn: delivered ? day(delivered) : null, voidedOn: i.status === "VOID" && voidedAt ? day(voidedAt) : null,
        patientMinor: minor(i.total) - minor(i.payerAmount), payerMinor: minor(i.payerAmount), taxMinor: minor(i.vatTotal),
        collections: i.payments.filter((p) => p.status === "SUCCEEDED" || p.status === "REFUNDED").map((p) => ({ ref: p.id, on: day(p.createdAt), debtor: p.payer === "PAYER" ? ("PAYER" as const) : ("PATIENT" as const), account: account(p.method), amountMinor: minor(p.amount) })),
        refunds: refunds.filter((r) => r.invoiceId === i.id).map((r) => {
          const two = approvals.find((a) => a.refund_id === r.id);
          return { ref: r.id, on: day(r.createdAt), account: account(i.payments.find((p) => p.id === r.paymentId)?.method ?? "CARD"), amountMinor: minor(r.amount), requestedBy: two?.requested_by ?? r.createdBy, approvedBy: two?.approved_by ?? null };
        }),
      };
    });
    const first = `${month}-01`, last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return {
      status: "ENABLED" as const, month, basis: "ACCRUAL (management accounting, ADR-113)", ...buildJournal(docs, { cutover, from: first, to: last }),
      notPosted: invoices.filter((i) => !i.orderId).map((i) => ({ ref: i.id, reason: "NO_DELIVERY_LINK" })),
    };
  }
}
