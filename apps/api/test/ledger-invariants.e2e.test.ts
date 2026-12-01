import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ledger as L } from "@kiorex/engines/testkit";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/**
 * E31 ledger invariants (Phase 0, P0 engine): the Lab money paths (invoices, payments, refunds, payer settlements, bank reconciliation)
 * must keep these true no matter what sequence of requests arrives, including replays and parallel requests:
 *   I1 exact money: every stored amount has at most 2 decimals and API figures equal stored figures in minor units (no float drift);
 *   I2 ledger is double entry: every entry has amount > 0 and debit != credit, and all account balances sum to zero;
 *   I3 balances equal the sum of entries: the ledger equals the payment and invoice tables (GET /billing/reconciliation reconciled);
 *   I4 an invoice's header equals its lines (gross, discount, VAT, total), total = subtotal + VAT;
 *   I5 an invoice's paidTotal equals its succeeded payments net of refunds, never above the total, and per-share (patient/payer) never overpaid;
 *   I6 every successful payment has exactly one ledger entry, every refund exactly one, failed payments none;
 *   I7 replays (same idempotency key) never post twice, also when sent in parallel; a key reused with different content is refused;
 *   I8 parallel refunds never refund more than was paid; parallel payments never overpay an invoice;
 *   I9 bank reconciliation never moves money: the ledger is identical before and after import, auto-match, manual match and close, and a payment is matched at most once.
 */

const minor = (n: unknown) => Math.round(Number(n) * 100);
/** Exact decimal helpers from the shared kit (@kiorex/engines/testkit ledger): sums and comparisons on decimal strings, no float. */
const neg = (x: unknown) => `-${x}`;
const S = (xs: unknown[]) => L.sum(xs.map(String));
const EQ = (a: unknown, b: unknown) => L.eq(String(a), String(b));

describe("E31 ledger invariants over the Lab money paths", () => {
  let t: TestApp;
  let lab: Lab;
  const T = () => lab.tokens;
  let seq = 0;
  const key = () => `inv-${Date.now()}-${++seq}`;
  const pay = (invoiceId: string, body: Record<string, unknown>, k = key(), token = T().FINANCE) => call(t, "POST", `/invoices/${invoiceId}/payments`, { token, headers: { "idempotency-key": k }, body });
  const invoiceFor = async (codes: string[], opts: { account?: string; discountPercent?: number; reason?: string; name?: string } = {}) => {
    const f = await makeOrder(t, lab, codes, { ...(opts.account ? { b2bAccountId: opts.account } : {}), patient: { ...PATIENT, fullName: opts.name ?? `Inv ${++seq}`, phone: `+2010000${String(70000 + seq)}` } });
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: T().RECEPTION, body: opts.discountPercent ? { discountPercent: opts.discountPercent, reason: opts.reason ?? "test" } : undefined });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    return inv.body;
  };

  /** All invariants over the whole organisation, straight from the database. */
  async function assertLedgerInvariants(label: string) {
    const org = lab.orgId;
    // I1 + I2
    const bad: any[] = await t.prisma.$queryRawUnsafe(`select id, amount::text, debit::text, credit::text from "LedgerEntry" where "orgId"=$1 and (amount <= 0 or debit = credit or amount <> round(amount, 2))`, org);
    assert.deepEqual(bad, [], `${label}: malformed ledger entries`);
    const bal: any[] = await t.prisma.$queryRawUnsafe(`select coalesce(sum(case when a.k='d' then amount else -amount end),0)::text as net from (select amount, 'd' as k from "LedgerEntry" where "orgId"=$1 union all select amount, 'c' from "LedgerEntry" where "orgId"=$1) a`, org);
    assert.equal(Number(bal[0].net), 0, `${label}: debits equal credits`);
    const accounts = await t.prisma.ledgerEntry.findMany({ where: { orgId: org } });
    L.assertExactMoney(`${label}: ledger amounts`, accounts.map((e) => String(e.amount)), 2);
    const parts = new Map<string, string[]>();
    for (const e of accounts) { parts.set(e.debit, [...(parts.get(e.debit) ?? []), String(e.amount)]); parts.set(e.credit, [...(parts.get(e.credit) ?? []), neg(e.amount)]); }
    const net = new Map([...parts].map(([acc, xs]) => [acc, S(xs)] as const));
    assert.ok(EQ(S([...net.values()]), 0), `${label}: account balances sum to zero (exact decimals)`);
    // I3 balances equal the sum of entries and the tables
    const rec = await call(t, "GET", "/billing/reconciliation", { token: T().FINANCE });
    assert.equal(rec.body.reconciled, true, `${label}: ledger equals tables ${JSON.stringify(rec.body.diffs)}`);
    for (const [acc, v] of net) assert.ok(EQ(rec.body.balances[acc] ?? 0, v), `${label}: API balance for ${acc} equals the sum of entries`);
    // I4 invoice headers equal lines; I5 paid totals
    const invs = await t.prisma.invoice.findMany({ where: { orgId: org }, include: { lines: true, payments: true } });
    for (const i of invs) {
      assert.ok(EQ(S([i.subtotal, i.vatTotal]), i.total), `${label}: ${i.number} total = subtotal + VAT`);
      assert.ok(EQ(S([i.grossSubtotal, neg(i.discountTotal)]), i.subtotal), `${label}: ${i.number} gross - discount = subtotal`);
      assert.ok(EQ(S(i.lines.map((l) => l.vatAmount)), i.vatTotal), `${label}: ${i.number} line VAT = header VAT`);
      assert.ok(EQ(S(i.lines.map((l) => l.discountAmount)), i.discountTotal), `${label}: ${i.number} line discounts = header discount`);
      assert.ok(EQ(S(i.lines.flatMap((l) => [l.unitPrice, neg(l.discountAmount)])), i.subtotal), `${label}: ${i.number} line nets = subtotal`);
      assert.ok(EQ(S(i.lines.map((l) => l.lineTotal)), i.total), `${label}: ${i.number} line totals = total`);
      const ok = i.payments.filter((p) => p.status === "SUCCEEDED" || p.status === "REFUNDED");
      const paid = S(ok.flatMap((p) => [p.amount, neg(p.refundedAmount)]));
      assert.ok(EQ(i.paidTotal, paid), `${label}: ${i.number} paidTotal = payments net of refunds`);
      assert.ok(L.cmp(String(i.paidTotal), String(i.total)) <= 0, `${label}: ${i.number} never overpaid`);
      const share = (w: string) => S(ok.filter((p) => p.payer === w).flatMap((p) => [p.amount, neg(p.refundedAmount)]));
      assert.ok(L.cmp(share("PAYER"), String(i.payerAmount)) <= 0, `${label}: ${i.number} payer share not overpaid`);
      assert.ok(L.cmp(share("PATIENT"), S([i.total, neg(i.payerAmount)])) <= 0, `${label}: ${i.number} patient share not overpaid`);
      if (i.status === "VOID") assert.ok(EQ(i.paidTotal, 0), `${label}: void invoice carries no payments`);
    }
    // I6 one ledger entry per payment and per refund
    const entries = await t.prisma.ledgerEntry.findMany({ where: { orgId: org } });
    const pays = await t.prisma.payment.findMany({ where: { orgId: org } });
    const refunds = await t.prisma.refund.findMany({ where: { orgId: org } });
    for (const p of pays) {
      const es = entries.filter((e) => e.refType === "Payment" && e.refId === p.id);
      if (p.status === "FAILED" || p.status === "PENDING") assert.equal(es.length, 0, `${label}: ${p.status} payment ${p.id} has no ledger entry`);
      else { assert.equal(es.length, 1, `${label}: payment ${p.id} has exactly one ledger entry`); assert.ok(EQ(es[0]!.amount, p.amount)); }
      const rs = refunds.filter((r) => r.paymentId === p.id);
      assert.ok(EQ(S(rs.map((r) => r.amount)), p.refundedAmount), `${label}: payment ${p.id} refundedAmount = sum of refunds`);
      assert.ok(L.cmp(String(p.refundedAmount), String(p.amount)) <= 0, `${label}: payment ${p.id} never refunded above its amount`);
      assert.equal(p.status === "REFUNDED", EQ(p.refundedAmount, p.amount) && p.status !== "FAILED", `${label}: payment ${p.id} status follows refunds`);
    }
    for (const r of refunds) {
      const es = entries.filter((e) => e.refType === "PaymentRefund" && e.refId === r.id);
      assert.equal(es.length, 1, `${label}: refund ${r.id} has exactly one ledger entry`);
      assert.ok(EQ(es[0]!.amount, r.amount));
    }
    // every ledger entry belongs to something that exists (no orphan postings)
    const known = new Set<string>([...pays.map((p) => p.id), ...refunds.map((r) => r.id), ...invs.map((i) => i.id)]);
    for (const e of entries) assert.ok(known.has(e.refId), `${label}: ledger entry ${e.id} (${e.refType}) refers to a real record`);
  }

  before(async () => { t = await bootApp(); lab = await makeLab(t, { vat: 14 }); });
  after(async () => t.close());

  it("empty organisation: invariants hold trivially", async () => { await assertLedgerInvariants("empty"); });

  it("I1/I4: awkward prices, discounts and VAT keep every figure exact to the piastre", async () => {
    const pcts = [3.5, 7, 12.5, 19, 0.5];
    for (const [n, codes] of [["CBC"], ["CBC", "GLU", "TSH"], ["GLU", "KFT", "LFT", "TSH"], ["TSH", "GLU"]].entries()) {
      const inv = await invoiceFor(codes, { discountPercent: pcts[n % pcts.length], reason: "rounding probe" });
      for (const k of ["subtotal", "vatTotal", "total", "discountTotal", "grossSubtotal"] as const) assert.equal(inv[k], Math.round(inv[k] * 100) / 100, `${k} has at most 2 decimals`);
    }
    await assertLedgerInvariants("rounding");
  });

  it("I1: three thirds make the whole; float-hostile instalments settle the invoice exactly", async () => {
    const inv = await invoiceFor(["CBC", "GLU"]);
    const third = Math.floor((inv.total * 100) / 3) / 100;
    const last = Math.round((inv.total - 2 * third) * 100) / 100;
    for (const amt of [third, third, last]) assert.equal((await pay(inv.id, { method: "CASH", amount: amt })).status, 201);
    const cur = (await call(t, "GET", `/invoices/${inv.id}`, { token: T().FINANCE })).body;
    assert.deepEqual([cur.status, cur.paidTotal, cur.patientOutstanding], ["PAID", inv.total, 0]);
    assert.equal((await pay(inv.id, { method: "CASH", amount: 0.01 })).body.code, "OVERPAYMENT", "one piastre over is refused");
    assert.equal((await pay(inv.id, { method: "CASH", amount: -5 })).status, 400);
    assert.equal((await pay(inv.id, { method: "CASH", amount: 0 })).status, 400);
    await assertLedgerInvariants("instalments");
  });

  it("I1: amounts with more than two decimals are never stored with hidden precision", async () => {
    const inv = await invoiceFor(["GLU"]);
    const r = await pay(inv.id, { method: "CASH", amount: 10.004 });
    if (r.status === 201) assert.equal(minor(r.body.payment.amount), 1000, "rounded to the piastre, never stored with extra precision");
    await assertLedgerInvariants("sub-piastre");
  });

  it("I7: replaying a payment with the same key never posts twice; a key reused with other content is refused", async () => {
    const inv = await invoiceFor(["CBC"]);
    const k = key();
    const a = await pay(inv.id, { method: "CASH", amount: 20 }, k);
    const b = await pay(inv.id, { method: "CASH", amount: 20 }, k);
    assert.equal(a.status, 201);
    assert.equal(b.body.replayed, true);
    assert.equal(b.body.payment.id, a.body.payment.id);
    assert.equal((await pay(inv.id, { method: "CASH", amount: 21 }, k)).status, 409, "same key, different amount");
    assert.equal((await pay(inv.id, { method: "CARD", amount: 20, cardToken: "tok_visa" }, k)).status, 409, "same key, different method");
    assert.equal(await t.prisma.payment.count({ where: { orgId: lab.orgId, idempotencyKey: k } }), 1);
    assert.equal(await t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId, refType: "Payment", refId: a.body.payment.id } }), 1);
    assert.equal((await pay(inv.id, { method: "CASH", amount: 5 }, "")).status, 400, "key required");
    await assertLedgerInvariants("replay");
  });

  it("I7: eight parallel requests with one key create one payment and one ledger entry", async () => {
    const inv = await invoiceFor(["CBC", "GLU"]);
    const k = key();
    const rs = await Promise.all(Array.from({ length: 8 }, () => pay(inv.id, { method: "CASH", amount: 30 }, k)));
    assert.ok(rs.every((r) => [200, 201].includes(r.status)), JSON.stringify(rs.map((r) => r.status)));
    assert.equal(new Set(rs.map((r) => r.body.payment.id)).size, 1);
    assert.equal(await t.prisma.payment.count({ where: { orgId: lab.orgId, idempotencyKey: k } }), 1);
    await assertLedgerInvariants("parallel same key");
  });

  it("I8: parallel payments with different keys can never overpay an invoice", async () => {
    const inv = await invoiceFor(["CBC", "GLU"]);
    const half = Math.floor(inv.total * 100 * 0.6) / 100;
    const rs = await Promise.all(Array.from({ length: 6 }, () => pay(inv.id, { method: "CASH", amount: half })));
    const ok = rs.filter((r) => r.status === 201).length;
    assert.equal(ok, 1, `only one 60% payment fits (got ${ok}: ${JSON.stringify(rs.map((r) => r.body.code ?? r.status))})`);
    await assertLedgerInvariants("parallel overpay");
  });

  it("refunds: partial, full, exceeding and parallel refunds; replays of a full refund never double post", async () => {
    const inv = await invoiceFor(["CBC", "GLU", "TSH"]);
    const p = (await pay(inv.id, { method: "CASH", amount: 100 })).body.payment;
    assert.equal((await call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, body: { amount: 30.1 } })).status, 201);
    assert.equal((await call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, body: { amount: 70 } })).body.code, "REFUND_EXCEEDS_PAYMENT");
    await assertLedgerInvariants("partial refund");
    // eight parallel full ("remaining") refunds: exactly one may succeed
    const rs = await Promise.all(Array.from({ length: 8 }, () => call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, body: {} })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, `exactly one parallel full refund wins (${JSON.stringify(rs.map((r) => r.body.code ?? r.status))})`);
    const row = await t.prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
    assert.equal(minor(row.refundedAmount), 10000);
    assert.equal(row.status, "REFUNDED");
    // parallel partial refunds that together exceed the payment: the sum never exceeds the payment
    const p2 = (await pay((await invoiceFor(["CBC"])).id, { method: "CASH", amount: 50 })).body.payment;
    const rs2 = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", `/payments/${p2.id}/refund`, { token: T().FINANCE, body: { amount: 20 } })));
    assert.equal(rs2.filter((r) => r.status === 201).length, 2, `20+20 fits, a third 20 does not (${JSON.stringify(rs2.map((r) => r.body.code ?? r.status))})`);
    await assertLedgerInvariants("parallel refunds");
  });

  it("I7: a refund replayed with an Idempotency-Key posts once", async () => {
    const inv = await invoiceFor(["CBC", "GLU"]);
    const p = (await pay(inv.id, { method: "CASH", amount: 60 })).body.payment;
    const k = key();
    const send = () => call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, headers: { "idempotency-key": k }, body: { amount: 10 } });
    const a = await send();
    const b = await send();
    assert.equal(a.status, 201);
    assert.equal(b.status, 201, JSON.stringify(b.body));
    assert.equal(b.body.refundId, a.body.refundId, "same refund returned");
    assert.equal(await t.prisma.refund.count({ where: { orgId: lab.orgId, paymentId: p.id } }), 1, "one refund row for one key");
    assert.equal((await call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, headers: { "idempotency-key": k }, body: { amount: 11 } })).status, 409, "key reused with another amount");
    const par = await Promise.all(Array.from({ length: 5 }, () => call(t, "POST", `/payments/${p.id}/refund`, { token: T().FINANCE, headers: { "idempotency-key": "par-" + k }, body: { amount: 5 } })));
    assert.ok(par.every((r) => r.status === 201), JSON.stringify(par.map((r) => r.body.code ?? r.status)));
    assert.equal(await t.prisma.refund.count({ where: { orgId: lab.orgId, paymentId: p.id } }), 2);
    await assertLedgerInvariants("refund idempotency");
  });

  it("payer settlements: share arithmetic, split instalments, over-settlement refused, refund of a settlement", async () => {
    const acc = await call(t, "POST", "/b2b-accounts", { token: T().FINANCE, body: { name: "Invariant Insurer", kind: "INSURANCE", discountPercent: 7.5, coveragePercent: 62.5, paymentTermsDays: 30 } });
    assert.equal(acc.status, 201, JSON.stringify(acc.body));
    const inv = await invoiceFor(["CBC", "GLU", "TSH"], { account: acc.body.id });
    assert.equal(minor(inv.payerAmount) + minor(inv.patientShare), minor(inv.total), "payer share + patient share = total");
    const third = Math.floor(inv.payerAmount * 100 / 3) / 100;
    assert.equal((await pay(inv.id, { method: "TRANSFER", payer: "PAYER", amount: third, reference: "T1" })).status, 201);
    assert.equal((await pay(inv.id, { method: "CHEQUE", payer: "PAYER", amount: third, reference: "C1" })).status, 201);
    assert.equal((await pay(inv.id, { method: "TRANSFER", payer: "PAYER", amount: inv.payerAmount })).body.code, "OVERPAYMENT");
    const rest = Math.round((inv.payerAmount - 2 * third) * 100) / 100;
    const last = await pay(inv.id, { method: "TRANSFER", payer: "PAYER", amount: rest, reference: "T2" });
    assert.equal(last.status, 201);
    assert.equal((await pay(inv.id, { method: "CASH", amount: inv.patientShare })).status, 201);
    assert.equal((await call(t, "GET", `/invoices/${inv.id}`, { token: T().FINANCE })).body.status, "PAID");
    assert.equal((await call(t, "POST", `/payments/${last.body.payment.id}/refund`, { token: T().FINANCE, body: { amount: 1 } })).status, 201);
    assert.equal((await call(t, "GET", `/invoices/${inv.id}`, { token: T().FINANCE })).body.status, "PARTIALLY_PAID");
    // parallel settlements of the remaining payer share: exactly one fits
    const inv2 = await invoiceFor(["CBC", "GLU"], { account: acc.body.id });
    const rs = await Promise.all(Array.from({ length: 5 }, () => pay(inv2.id, { method: "TRANSFER", payer: "PAYER", amount: inv2.payerAmount })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
    await assertLedgerInvariants("payer settlements");
  });

  it("card payments: a declined charge leaves no ledger trace; an approved one posts once", async () => {
    const inv = await invoiceFor(["CBC"]);
    const declined = await pay(inv.id, { method: "CARD", amount: 10, cardToken: "tok_decline" });
    const ok = await pay(inv.id, { method: "CARD", amount: 10, cardToken: "tok_visa" });
    assert.ok(declined.status === 422 || declined.status === 201, `declined: ${declined.status}`);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    await assertLedgerInvariants("card");
  });

  it("void: an unpaid invoice voids to zero impact, a paid one cannot void, void is idempotent", async () => {
    const inv = await invoiceFor(["CBC", "GLU"]);
    assert.equal((await call(t, "POST", `/invoices/${inv.id}/void`, { token: T().FINANCE, body: { reason: "wrong order" } })).status, 201);
    assert.equal((await call(t, "POST", `/invoices/${inv.id}/void`, { token: T().FINANCE, body: { reason: "again" } })).status, 201);
    const voidEntries = await t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId, refType: "InvoiceVoid", refId: inv.id } });
    assert.ok(voidEntries <= 2, `void posts once (${voidEntries} entries: revenue and VAT)`);
    const paid = await invoiceFor(["CBC"]);
    await pay(paid.id, { method: "CASH", amount: 1 });
    assert.equal((await call(t, "POST", `/invoices/${paid.id}/void`, { token: T().FINANCE, body: { reason: "x" } })).body.code, "INVOICE_HAS_PAYMENTS");
    assert.equal((await pay(inv.id, { method: "CASH", amount: 5 })).body.code, "INVOICE_NOT_PAYABLE");
    await assertLedgerInvariants("void");
  });

  it("an order has one live invoice: parallel invoicing of the same order posts revenue once", async () => {
    const f = await makeOrder(t, lab, ["CBC"], { patient: { ...PATIENT, fullName: "Dup Inv", phone: "+201000099001" } });
    const rs = await Promise.all(Array.from({ length: 5 }, () => call(t, "POST", `/orders/${f.orderId}/invoice`, { token: T().RECEPTION })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.body.code ?? r.status)));
    assert.equal(await t.prisma.invoice.count({ where: { orderId: f.orderId, status: { not: "VOID" } } }), 1);
    await assertLedgerInvariants("duplicate invoice");
  });

  it("I9: bank reconciliation never moves money and never matches a payment twice", async () => {
    const acc = await call(t, "POST", "/b2b-accounts", { token: T().FINANCE, body: { name: "Bank Recon Payer", kind: "CORPORATE", coveragePercent: 100, paymentTermsDays: 30 } });
    const inv = await invoiceFor(["CBC", "GLU"], { account: acc.body.id });
    const p1 = (await pay(inv.id, { method: "TRANSFER", payer: "PAYER", amount: 40, reference: "BANK-REF-1" })).body.payment;
    const p2 = (await pay(inv.id, { method: "TRANSFER", payer: "PAYER", amount: 40, reference: "BANK-REF-2" })).body.payment;
    const today = new Date().toISOString().slice(0, 10);
    const csv = `date,amount,reference,description\n${today},40.00,BANK-REF-1,payment one\n${today},40.00,BANK-REF-2,payment two\n${today},123.45,UNKNOWN,stray credit\n`;
    const snap = async () => JSON.stringify((await t.prisma.ledgerEntry.findMany({ where: { orgId: lab.orgId }, orderBy: { id: "asc" } })).map((e) => [e.id, e.amount.toString()]));
    const before = await snap();
    const payBefore = JSON.stringify((await t.prisma.payment.findMany({ where: { orgId: lab.orgId }, orderBy: { id: "asc" }, select: { id: true, amount: true, refundedAmount: true, status: true } })));
    const imp = await call(t, "POST", "/reconciliation/statements", { token: T().FINANCE, body: { csv, filename: "inv.csv" } });
    assert.equal(imp.status, 201, JSON.stringify(imp.body));
    const again = await call(t, "POST", "/reconciliation/statements", { token: T().FINANCE, body: { csv, filename: "inv.csv" } });
    assert.equal(again.body.replayed, true, "re-importing the same statement is a replay");
    assert.equal(await t.prisma.bankStatement.count({ where: { orgId: lab.orgId } }), 1);
    const [m1, m2] = await Promise.all([call(t, "POST", `/reconciliation/statements/${imp.body.id}/auto-match`, { token: T().FINANCE }), call(t, "POST", `/reconciliation/statements/${imp.body.id}/auto-match`, { token: T().FINANCE })]);
    assert.ok(m1.status < 500 && m2.status < 500, `auto-match twice in parallel: ${m1.status} ${m2.status}`);
    const lines = await t.prisma.bankStatementLine.findMany({ where: { orgId: lab.orgId } });
    const matched = lines.filter((l) => l.paymentId);
    assert.equal(new Set(matched.map((l) => l.paymentId)).size, matched.length, "a payment is matched to at most one line");
    const stray = lines.find((l) => minor(l.amount) === 12345)!;
    assert.equal((await call(t, "POST", `/reconciliation/lines/${stray.id}/match`, { token: T().FINANCE, body: { paymentId: p1.id } })).status >= 400, true, "a payment already matched cannot be matched again");
    assert.equal((await call(t, "POST", `/reconciliation/lines/${stray.id}/ignore`, { token: T().FINANCE, body: { reason: "bank interest" } })).status, 201);
    const prep = await call(t, "POST", `/reconciliation/statements/${imp.body.id}/prepare-close`, { token: T().FINANCE });
    assert.equal(prep.status, 201, JSON.stringify(prep.body));
    assert.equal((await call(t, "POST", `/reconciliation/statements/${imp.body.id}/approve-close`, { token: T().FINANCE })).status >= 400, true, "the preparer cannot approve their own close");
    assert.equal((await call(t, "POST", `/reconciliation/statements/${imp.body.id}/approve-close`, { token: T().OWNER })).status, 201);
    assert.equal(await snap(), before, "ledger identical after import, matching, ignoring and closing");
    assert.equal(JSON.stringify((await t.prisma.payment.findMany({ where: { orgId: lab.orgId }, orderBy: { id: "asc" }, select: { id: true, amount: true, refundedAmount: true, status: true } }))), payBefore, "payments untouched by reconciliation");
    assert.notEqual(p1.id, p2.id);
    await assertLedgerInvariants("bank reconciliation");
  });

  it("final: all invariants still hold after the whole scenario set", async () => { await assertLedgerInvariants("final"); });
});
