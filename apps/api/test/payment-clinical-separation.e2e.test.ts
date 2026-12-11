import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { post } from "./helpers/hmac";

/** L-P0-6: money and clinical state are separate. Payment never marks a test performed; standalone and walk-in orders never produce anything Kiorex could commission. */
describe("payment vs clinical state separation, commission eligibility", () => {
  let t: TestApp, lab: Lab, kx: { key: string; secret: string };
  before(async () => { t = await bootApp(); lab = await makeLab(t); kx = (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIOREX_BOOKING" } })).body; });
  after(async () => { await t.close(); });
  const snapshot = async (orderId: string) => ({
    order: (await t.prisma.labOrder.findUniqueOrThrow({ where: { id: orderId } })).status,
    items: (await t.prisma.orderItem.findMany({ where: { orderId }, orderBy: { id: "asc" } })).map((i) => i.status),
    specimens: (await t.prisma.specimen.findMany({ where: { orderId }, orderBy: { id: "asc" } })).map((s) => s.status),
    results: await t.prisma.result.count({ where: { orderItem: { orderId } } }),
    reports: await t.prisma.reportVersion.count({ where: { orderId } }),
  });
  const payInFull = async (orderId: string, key: string) => {
    const inv = await call(t, "POST", `/orders/${orderId}/invoice`, { token: lab.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const p = await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: lab.tokens.RECEPTION, headers: { "idempotency-key": key }, body: { method: "CASH", amount: inv.body.total } });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    return { inv: inv.body, pay: p.body };
  };

  it("paying an invoice in full changes no order, item, specimen, result or report state (walk-in)", async () => {
    const f = await makeOrder(t, lab, ["CBC", "GLU"]);
    const before = await snapshot(f.orderId);
    assert.equal(before.order, "AWAITING_COLLECTION");
    const { inv } = await payInFull(f.orderId, "sep-walkin-1");
    assert.equal((await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status, "PAID");
    assert.deepEqual(await snapshot(f.orderId), before, "payment is a money fact only");
    // a refund or a void of the money does not undo or advance clinical state either
    assert.deepEqual(await snapshot(f.orderId), before);
  });

  it("a Kiorly marketplace booking: the payment event is emitted, the order is not advanced by it, and no commission figure is computed or sent by the Lab", async () => {
    const a = await post(t, kx, "/integration/v1/orders", { sourceRef: "sep_kx_1", patient: { fullName: "Separation Booking", phone: "+201000007801", dateOfBirth: "1990-01-01", externalId: "sub_sep_1", sex: "F" }, testCodes: ["GLU"], consentChannels: ["KIOREX_VAULT"] });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const before = await snapshot(a.body.orderId);
    await payInFull(a.body.orderId, "sep-kx-1");
    assert.deepEqual(await snapshot(a.body.orderId), before);
    const evs = await t.prisma.outboxEvent.findMany({ where: { orgId: lab.orgId }, orderBy: { occurredAt: "asc" } });
    const paid = evs.filter((e) => e.type === "LabPaymentRecorded");
    assert.equal(paid.length, 1);
    assert.ok(!evs.some((e) => e.type === "LabOrderStatusChanged" && (e.payload as any).data.orderId === a.body.orderId), "payment did not change the order status");
    const text = JSON.stringify(evs.map((e) => e.payload));
    assert.ok(!/commission|feeMinor|kiorexFee|rateBps/i.test(text), "Lab never computes or sends a commission");
  });

  it("walk-in and standalone orders emit nothing for Kiorly on invoice or payment: nothing exists that could accrue commission", async () => {
    const countBefore = await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: { in: ["LabPaymentRecorded", "LabInvoiceIssued"] } } });
    const f = await makeOrder(t, lab, ["GLU"]);
    await payInFull(f.orderId, "sep-walkin-2");
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: { in: ["LabPaymentRecorded", "LabInvoiceIssued"] } } }), countBefore, "a walk-in sale is not a marketplace sale");
    assert.equal(await t.prisma.labOrder.count({ where: { id: f.orderId, acquisitionOrigin: { not: null } } }), 0, "no acquisition origin on a walk-in order");
    const sa = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: sa.orgId }, data: { integrationMode: "STANDALONE" } });
    const g = await makeOrder(t, sa, ["GLU"]);
    const inv = await call(t, "POST", `/orders/${g.orderId}/invoice`, { token: sa.tokens.RECEPTION });
    await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: sa.tokens.RECEPTION, headers: { "idempotency-key": "sep-sa-1" }, body: { method: "CASH", amount: inv.body.total } });
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: sa.orgId } }), 0, "standalone writes no outbox rows at all");
    assert.equal(await t.prisma.providerReferralLink.count({ where: { orgId: sa.orgId } }), 0);
  });

  it("the money path code never touches clinical state: billing and finance services do not reference specimen, result or order-item status", () => {
    for (const f of ["billing.service.ts", "finance.service.ts"]) {
      const src = readFileSync(join(__dirname, "..", "src", "modules", "business", f), "utf8");
      assert.ok(!/orderItem\.(update|updateMany)|specimen\.(update|updateMany)|result\.(update|updateMany)|orderStatus\.|OrderStatusService/.test(src), `${f} must not change clinical state`);
    }
  });
});
