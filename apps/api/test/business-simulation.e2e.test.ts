import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/** Six synthetic months of a laboratory: orders, invoices, part and full payments, one void, expenses; the totals must agree with the records. */
describe("six synthetic months reconcile", () => {
  let t: TestApp;
  let lab: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => t.close());

  it("revenue by month, money collected and money owed come out of the same records", async () => {
    const as = lab.tokens.OWNER;
    const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
    const billed: Record<string, number> = {};
    let owed = 0, n = 0;
    for (const [m, month] of months.entries()) {
      billed[month] = 0;
      for (let k = 0; k < 2 + (m % 3); k++) {
        const f = await makeOrder(t, lab, k % 2 ? ["CBC"] : ["CBC", "GLU"]);
        const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: lab.tokens.RECEPTION });
        assert.equal(inv.status, 201, JSON.stringify(inv.body));
        const at = new Date(`${month}-1${k}T09:00:00Z`);
        await t.prisma.invoice.update({ where: { id: inv.body.id }, data: { issuedAt: at, createdAt: at } });
        if (++n === 4) {
          assert.equal((await call(t, "POST", `/invoices/${inv.body.id}/void`, { token: as, body: { reason: "raised twice" } })).status, 201);
          continue;
        }
        billed[month] += inv.body.subtotal;
        const paid = n % 3 === 0 ? 0 : n % 3 === 1 ? inv.body.total : 50;
        if (paid) {
          const pay = await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: lab.tokens.RECEPTION, body: { method: "CASH", amount: paid }, headers: { "idempotency-key": `sim-${Date.now()}-${n}` } });
          assert.equal(pay.status, 201, JSON.stringify(pay.body));
        }
        owed += inv.body.total - paid;
      }
    }
    for (const month of months) {
      const s = await call(t, "GET", `/finance/summary?from=${month}-01&to=${month}-28`, { token: as });
      assert.equal(s.status, 200, JSON.stringify(s.body));
      assert.equal(s.body.revenue, billed[month], `${month}: ${JSON.stringify(s.body)}`);
    }
    const invoices = await t.prisma.invoice.findMany({ where: { orgId: lab.orgId, status: { not: "VOID" } }, include: { payments: true } });
    const left = invoices.reduce((a, i) => a + Number(i.total) - i.payments.filter((p) => p.status === "SUCCEEDED").reduce((x, p) => x + Number(p.amount), 0), 0);
    assert.equal(Math.round(left * 100), Math.round(owed * 100), "what is owed agrees with the payments on record");
    const aging = await call(t, "GET", "/finance/aging?asOf=2026-07-31", { token: as });
    assert.equal(aging.status, 200, JSON.stringify(aging.body));
    assert.ok(JSON.stringify(aging.body).includes(String(Math.round(owed * 100) / 100)), JSON.stringify(aging.body).slice(0, 600));
  });
});
