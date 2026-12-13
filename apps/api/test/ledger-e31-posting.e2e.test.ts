import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ledger as L } from "@kiorly/engines/testkit";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { KERNEL_LEDGER, type LedgerPort } from "../src/kernel-adapter/ports";
import { PayLinksService } from "../src/modules/business/paylinks.service";

/**
 * E31 Financial Ledger closure (engine adoption gap E31:L, Gate D). The Lab's ledger already posted one balanced entry per money movement inside the
 * business transaction and refused UPDATE / DELETE (ledger-gate-d, ledger-invariants). These cases close what was still open:
 *   P1 idempotent posting in the ledger itself: the same business posting (posting key) written twice is stored once, not only guarded by the callers;
 *   P2 concurrent-safe: eight parallel writers of one posting store one entry (unique (orgId, postingKey), ON CONFLICT DO NOTHING);
 *   P3 a Kiorly Pay refund callback retried after the Lab crashed between booking the refund and closing the link books the refund once;
 *   P4 sum zero: every posting balances (one amount, debit <> credit) and each organisation's ledger nets to zero per currency.
 * Synthetic data, private database.
 */
describe("E31 ledger: posting keys, parallel posting, crash-safe Kiorly Pay refunds, zero-sum", () => {
  let t: TestApp, lab: Lab, ledger: LedgerPort, links: PayLinksService;
  let seq = 0;
  const run = Date.now().toString(36);
  const prevMode = process.env.PAYMENT_MODE;
  before(async () => { process.env.PAYMENT_MODE = "mock"; t = await bootApp(); lab = await makeLab(t, { vat: 14 }); ledger = t.app.get(KERNEL_LEDGER); links = t.app.get(PayLinksService); });
  after(async () => { if (prevMode === undefined) delete process.env.PAYMENT_MODE; else process.env.PAYMENT_MODE = prevMode; await t.close(); });
  const count = (refType: string, refId: string) => t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId, refType, refId } });

  it("P1: the same business posting written twice is stored once", async () => {
    const refId = `e31-p1-${run}`;
    const e = { orgId: lab.orgId, refType: "E31Probe", refId, debit: "CASH_DRAWER" as const, credit: "RECEIVABLES" as const, amount: 12.5, currency: "EGP" };
    await ledger.post(e); await ledger.post(e);
    assert.equal(await count("E31Probe", refId), 1);
    // a different leg of the same reference is another posting (an invoice posts revenue and VAT separately)
    await ledger.post({ ...e, credit: "VAT_PAYABLE" });
    assert.equal(await count("E31Probe", refId), 2);
  });

  it("P2: eight parallel writers of one posting store one entry", async () => {
    const refId = `e31-p2-${run}`;
    const e = { orgId: lab.orgId, refType: "E31Probe", refId, debit: "BANK" as const, credit: "RECEIVABLES" as const, amount: 7, currency: "EGP" };
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => t.prisma.$transaction((tx) => ledger.post(e, tx))));
    assert.ok(r.every((x) => x.status === "fulfilled"), JSON.stringify(r.filter((x) => x.status === "rejected")));
    assert.equal(await count("E31Probe", refId), 1);
  });

  it("P3: a refund callback retried after a crash between booking the refund and closing the link books the refund once", async () => {
    const f = await makeOrder(t, lab, ["CBC"], {});
    const inv = (await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: lab.tokens.RECEPTION })).body as { id: string; total: number };
    const mk = await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 40 } });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    const linkId = mk.body.link.id as string;
    assert.equal(await links.onPaid(mk.body.link.providerRef), true);
    const paidLink = await t.prisma.payLink.findUniqueOrThrow({ where: { id: linkId } });
    assert.equal(paidLink.status, "PAID");
    const refundRef = `rfd_e31_${run}_${++seq}`;
    const pending = { status: "REFUND_PENDING" as const, refundRef, refundAmount: 15, refundedAmount: 0 };
    await t.prisma.payLink.update({ where: { id: linkId }, data: pending });
    assert.equal(await links.onRefundSucceeded(refundRef), true);
    // the crash: the refund and its ledger entry committed, the link update did not; the callback is delivered again
    await t.prisma.payLink.update({ where: { id: linkId }, data: pending });
    assert.equal(await links.onRefundSucceeded(refundRef), true);
    const refunds = await t.prisma.refund.findMany({ where: { orgId: lab.orgId, paymentId: paidLink.paymentId! } });
    assert.equal(refunds.length, 1, "refunded once");
    assert.equal(await t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId, refType: "PaymentRefund", refId: refunds[0]!.id } }), 1);
    const after = await t.prisma.payLink.findUniqueOrThrow({ where: { id: linkId } });
    assert.deepEqual([after.status, Number(after.refundedAmount), after.refundRef], ["PAID", 15, null]);
    const invNow = await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } });
    assert.ok(L.eq(String(invNow.paidTotal), "25.00"), `paid total ${invNow.paidTotal}`);
  });

  it("P4: every posting balances and the organisation nets to zero per currency", async () => {
    const rows = await t.prisma.ledgerEntry.findMany({ where: { orgId: lab.orgId } });
    assert.ok(rows.length > 0);
    for (const r of rows) { assert.ok(Number(r.amount) > 0, "positive"); assert.notEqual(r.debit, r.credit); }
    const bal = await ledger.balances(lab.orgId);
    assert.ok(L.eq(L.sum(Object.values(bal).map(String)), "0"), JSON.stringify(bal));
    const currencies = new Set(rows.map((r) => r.currency));
    for (const cur of currencies) {
      const net = new Map<string, string[]>();
      for (const r of rows.filter((x) => x.currency === cur)) { net.set(r.debit, [...(net.get(r.debit) ?? []), String(r.amount)]); net.set(r.credit, [...(net.get(r.credit) ?? []), `-${r.amount}`]); }
      assert.ok(L.eq(L.sum([...net.values()].map((v) => L.sum(v))), "0"), `${cur} nets to zero`);
    }
  });
});
