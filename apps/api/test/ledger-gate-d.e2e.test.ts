import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ledger as L } from "@kiorly/engines/testkit";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/**
 * Phase 0 Gate D (financial integrity), Lab ledger part. Complements ledger-invariants.e2e (I1 to I9) with the structural reversal rules:
 *   D1 balance: every organisation's ledger nets to zero over all accounts, and one organisation's entries never appear in another's balances;
 *   D2 idempotent posting: replays and parallel repeats of invoice, payment, refund and void post exactly once per business event;
 *   D3 reversal symmetry: a refund posts the mirror of its payment (accounts swapped), a void the mirror of its invoice (accounts swapped, equal amounts);
 *   D4 a full reversal nets to zero per account (invoice + void; payment + full refund);
 *   D5 the ledger is append-only in the database (UPDATE and DELETE refused).
 * Synthetic data, private database. Exact decimals through the shared kit (no float).
 */
describe("Gate D: Lab ledger reversal symmetry, idempotent posting, balance", () => {
  let t: TestApp, lab: Lab, other: Lab;
  let seq = 0;
  const T = () => lab.tokens;
  const S = (xs: unknown[]) => L.sum(xs.map(String));
  const EQ = (a: unknown, b: unknown) => L.eq(String(a), String(b));
  const invoiceFor = async (codes: string[], who: Lab = lab) => {
    const f = await makeOrder(t, who, codes, { patient: { ...PATIENT, fullName: `GateD ${++seq}`, phone: `+2010000${String(81000 + seq)}` } });
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: who.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    return inv.body;
  };
  const pay = (invoiceId: string, amount: number, k = `gd-${Date.now()}-${++seq}`, who: Lab = lab) => call(t, "POST", `/invoices/${invoiceId}/payments`, { token: who.tokens.FINANCE, headers: { "idempotency-key": k }, body: { method: "CASH", amount } });
  const entries = (refType: string, refId: string) => t.prisma.ledgerEntry.findMany({ where: { orgId: lab.orgId, refType, refId } });
  /** Net per account for a set of entries (debit +, credit -), exact decimals. */
  const net = (es: { debit: string; credit: string; amount: unknown }[]) => {
    const m = new Map<string, string[]>();
    for (const e of es) { m.set(e.debit, [...(m.get(e.debit) ?? []), String(e.amount)]); m.set(e.credit, [...(m.get(e.credit) ?? []), `-${e.amount}`]); }
    return new Map([...m].map(([k, v]) => [k, S(v)] as const));
  };

  before(async () => { t = await bootApp(); lab = await makeLab(t, { vat: 14 }); other = await makeLab(t, { vat: 14 }); });
  after(async () => t.close());

  it("D3 + D4: a void is the exact mirror of its invoice (accounts swapped, equal amounts) and invoice + void net to zero on every account", async () => {
    const inv = await invoiceFor(["CBC", "GLU"]);
    assert.equal((await call(t, "POST", `/invoices/${inv.id}/void`, { token: T().FINANCE, body: { reason: "synthetic wrong order" } })).status, 201);
    const issued = await entries("Invoice", inv.id);
    const voided = await entries("InvoiceVoid", inv.id);
    assert.ok(issued.length >= 1);
    assert.equal(voided.length, issued.length, "one reversal per original entry");
    for (const e of issued) assert.ok(voided.some((v) => v.debit === e.credit && v.credit === e.debit && EQ(v.amount, e.amount)), `mirror of ${e.debit}/${e.credit} ${e.amount}`);
    for (const [acc, v] of net([...issued, ...voided])) assert.ok(EQ(v, 0), `${acc} nets to zero after a void (${v})`);
  });

  it("D3 + D4: a refund is the mirror of its payment; a full refund in parts nets the payment to zero on every account", async () => {
    const inv = await invoiceFor(["CBC", "GLU", "TSH"]);
    const p = (await pay(inv.id, 100)).body.payment;
    const pe = await entries("Payment", p.id);
    assert.equal(pe.length, 1);
    for (const amount of [33.33, 33.33]) assert.equal((await call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, body: { amount } })).status, 201);
    assert.equal((await call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, body: {} })).status, 201, "the remaining 33.34");
    const refunds = await t.prisma.refund.findMany({ where: { orgId: lab.orgId, paymentId: p.id } });
    const re = (await Promise.all(refunds.map((r) => entries("PaymentRefund", r.id)))).flat();
    assert.equal(re.length, 3);
    for (const r of re) assert.deepEqual([r.debit, r.credit], [pe[0]!.credit, pe[0]!.debit], "refund posts the payment's accounts swapped");
    assert.ok(EQ(S(re.map((r) => r.amount)), pe[0]!.amount), "refunds sum exactly to the payment (33.33 + 33.33 + 33.34)");
    for (const [acc, v] of net([...pe, ...re])) assert.ok(EQ(v, 0), `${acc} nets to zero after a full refund (${v})`);
  });

  it("D2: parallel voids of one invoice post the reversal once; a replayed payment and a replayed invoice request post once", async () => {
    const inv = await invoiceFor(["CBC"]);
    const vs = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", `/invoices/${inv.id}/void`, { token: T().FINANCE, body: { reason: "parallel synthetic void" } })));
    assert.ok(vs.every((v) => v.status === 201 || v.status === 409), JSON.stringify(vs.map((v) => v.body.code ?? v.status)));
    assert.equal((await entries("InvoiceVoid", inv.id)).length, (await entries("Invoice", inv.id)).length, "exactly one reversal set");
    const inv2 = await invoiceFor(["GLU"]);
    const k = `gd-replay-${++seq}`;
    const ps = await Promise.all(Array.from({ length: 6 }, () => pay(inv2.id, 10, k)));
    assert.ok(ps.every((r) => r.status === 201 || r.status === 200), JSON.stringify(ps.map((r) => r.body.code ?? r.status)));
    const pays = await t.prisma.payment.findMany({ where: { orgId: lab.orgId, invoiceId: inv2.id } });
    assert.equal(pays.length, 1);
    assert.equal((await entries("Payment", pays[0]!.id)).length, 1, "one ledger entry for six identical requests");
    const order = await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv2.id }, select: { orderId: true } });
    assert.equal((await call(t, "POST", `/orders/${order.orderId}/invoice`, { token: T().RECEPTION })).status, 409, "a second invoice for the order is refused");
    assert.equal((await entries("Invoice", inv2.id)).length >= 1, true);
    assert.equal(await t.prisma.invoice.count({ where: { orgId: lab.orgId, orderId: order.orderId, status: { not: "VOID" } } }), 1);
  });

  it("D5: ledger entries cannot be changed or deleted in the database", async () => {
    const e = await t.prisma.ledgerEntry.findFirstOrThrow({ where: { orgId: lab.orgId } });
    await assert.rejects(t.prisma.ledgerEntry.update({ where: { id: e.id }, data: { amount: 1 } }));
    await assert.rejects(t.prisma.ledgerEntry.delete({ where: { id: e.id } }));
  });

  it("D1: each organisation's ledger nets to zero, the API balance equals the entries, and another organisation's money never appears", async () => {
    const inv = await invoiceFor(["CBC"], other);
    await pay(inv.id, 25, `gd-other-${++seq}`, other);
    for (const who of [lab, other]) {
      const es = await t.prisma.ledgerEntry.findMany({ where: { orgId: who.orgId } });
      L.assertExactMoney(`org ${who.slug}`, es.map((x) => String(x.amount)), 2);
      const n = net(es);
      assert.ok(EQ(S([...n.values()]), 0), `${who.slug}: debits equal credits`);
      const rec = await call(t, "GET", "/billing/reconciliation", { token: who.tokens.FINANCE });
      assert.equal(rec.body.reconciled, true, JSON.stringify(rec.body.diffs));
      for (const [acc, v] of n) assert.ok(EQ(rec.body.balances[acc] ?? 0, v), `${who.slug}: API balance ${acc}`);
    }
    const otherIds = new Set((await t.prisma.ledgerEntry.findMany({ where: { orgId: other.orgId }, select: { refId: true } })).map((x) => x.refId));
    const mine = await t.prisma.ledgerEntry.findMany({ where: { orgId: lab.orgId }, select: { refId: true } });
    assert.ok(mine.every((x) => !otherIds.has(x.refId)), "no shared postings");
  });
});
