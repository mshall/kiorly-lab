import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

describe("lab ADR-113 journal and refund second person", () => {
  let t: TestApp, lab: Lab;
  const month = new Date().toISOString().slice(0, 7);
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("is off without a cut-over date; then money before release is a deposit, and a refund needs a second person", async () => {
    const { orderId } = await makeOrder(t, lab, ["GLU"]);
    const inv = await call(t, "POST", `/orders/${orderId}/invoice`, { token: lab.tokens.OWNER, body: {} });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const paid = await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: lab.tokens.OWNER, body: { method: "CASH", amount: inv.body.total }, headers: { "idempotency-key": "journal-test-1" } });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    const journal = async () => (await call(t, "GET", `/finance/journal?month=${month}`, { token: lab.tokens.OWNER })).body;
    assert.equal((await journal()).status, "NOT_ENABLED");
    await t.prisma.$executeRaw`insert into accounting_cutover(org_id, starts_on, set_by) values (${lab.orgId}, ${`${month}-01`}::date, 'test')`;
    const j = await journal();
    assert.equal(j.status, "ENABLED", JSON.stringify(j));
    const net = j.netDebitByAccountMinor.EGP;
    assert.equal(net.REVENUE, undefined, "nothing released: no revenue");
    assert.equal(net.CASH, -net.CUSTOMER_DEPOSITS);
    const payment = await t.prisma.payment.findFirstOrThrow({ where: { invoiceId: inv.body.id } });
    const direct = await call(t, "POST", `/payments/${payment.id}/refund`, { token: lab.tokens.OWNER, body: {} });
    assert.equal(direct.body.code, "REFUND_NEEDS_APPROVAL", JSON.stringify(direct.body));
    const asked = await call(t, "POST", `/payments/${payment.id}/refund-requests`, { token: lab.tokens.OWNER, body: { reason: "billed twice" } });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const set = await call(t, "PUT", "/finance/settings", { token: lab.tokens.OWNER, body: { thresholds: { supplierRiseBps: 1500 } } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body.thresholds, { supplierRiseBps: 1500 });
    assert.equal((await call(t, "PUT", "/finance/settings", { token: lab.tokens.OWNER, body: { cutover: "2020-01-01" } })).status, 400);
    const byBranch = await call(t, "GET", "/finance/profitability?by=branch", { token: lab.tokens.OWNER });
    assert.equal(byBranch.status, 200, JSON.stringify(byBranch.body));
    assert.ok(byBranch.body.rows[0].revenueMinor > 0);
    assert.equal((await call(t, "GET", "/finance/profitability?by=payer", { token: lab.tokens.OWNER })).status, 200);
    assert.equal((await call(t, "GET", "/refund-requests", { token: lab.tokens.OWNER })).body[0].mine, true);
    assert.equal((await call(t, "POST", `/refund-requests/${asked.body.id}/approve`, { token: lab.tokens.OWNER, body: {} })).body.code, "SECOND_PERSON_REQUIRED");
    const ok = await call(t, "POST", `/refund-requests/${asked.body.id}/approve`, { token: lab.tokens.RECEPTION, body: {} });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const after_ = await journal();
    assert.equal(after_.netDebitByAccountMinor.EGP.CASH, 0);
    assert.equal(after_.exceptions.length, 0);
  });
});
