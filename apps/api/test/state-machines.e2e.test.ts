import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/** E44 through the real routes: every out-of-order step is refused with a 4xx and leaves the stored state untouched. */
describe("E44 domain state machines refuse out-of-order steps", () => {
  let t: TestApp; let lab: Lab;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });
  const refused = (r: { status: number }, what: string) => assert.ok(r.status >= 400 && r.status < 500, `${what} answered ${r.status}`);

  it("specimen: receive and process before collection, collect twice, and any step backwards are refused", async () => {
    const f = await makeOrder(t, lab, ["GLU"]); const s = f.specimens[0]!;
    const status = async () => (await t.prisma.specimen.findUniqueOrThrow({ where: { id: s.id } })).status;
    assert.equal(await status(), "PENDING_COLLECTION");
    refused(await call(t, "POST", `/specimens/${s.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: s.barcode } }), "receive before collect");
    refused(await call(t, "POST", `/specimens/${s.id}/process`, { token: T().TECHNOLOGIST, body: { scannedBarcode: s.barcode } }), "process before collect");
    assert.equal(await status(), "PENDING_COLLECTION");
    assert.equal((await call(t, "POST", `/specimens/${s.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: s.barcode } })).status, 201);
    refused(await call(t, "POST", `/specimens/${s.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: s.barcode } }), "collect twice");
    refused(await call(t, "POST", `/specimens/${s.id}/process`, { token: T().TECHNOLOGIST, body: { scannedBarcode: s.barcode } }), "process before receive");
    assert.equal(await status(), "COLLECTED");
    assert.equal((await call(t, "POST", `/specimens/${s.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: s.barcode } })).status, 201);
    refused(await call(t, "POST", `/specimens/${s.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: s.barcode } }), "collect after receive");
    refused(await call(t, "POST", `/specimens/${s.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: s.barcode } }), "receive twice");
    assert.equal(await status(), "RECEIVED");
  });

  it("order: batch validation is a no-op and signing is refused before results exist; no report row appears", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    const batch = await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    assert.deepEqual([batch.status, batch.body], [201, []], "the batch route validates only TECH_VALIDATED results: with none it does nothing (pinned)");
    refused(await call(t, "POST", `/results/does-not-exist/medical-validate`, { token: T().AUTHORIZED_SIGNATORY }), "medical validate of an unknown result");
    refused(await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY }), "sign with no validated results");
    assert.equal(await t.prisma.reportVersion.count({ where: { orderId: f.orderId } }), 0);
    assert.notEqual((await t.prisma.labOrder.findUniqueOrThrow({ where: { id: f.orderId } })).status, "RELEASED");
  });

  it("purchase order: send twice, send or cancel a cancelled PO, and cancel after cancel are refused; draft to sent to cancelled works", async () => {
    const sup = (await call(t, "POST", "/inventory/suppliers", { token: T().BRANCH_MANAGER, body: { name: "SM Supplier" } })).body.id;
    const item = (await call(t, "POST", "/inventory/items", { token: T().BRANCH_MANAGER, body: { code: "SM-1", name: "SM reagent", unit: "box" } })).body.id;
    const mk = async () => (await call(t, "POST", "/inventory/purchase-orders", { token: T().BRANCH_MANAGER, body: { supplierId: sup, lines: [{ itemId: item, qty: 1, unitCost: 10 }] } })).body.id as string;
    const st = async (id: string) => (await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id } })).status;
    const a = await mk();
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${a}/send`, { token: T().BRANCH_MANAGER })).status, 201);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${a}/send`, { token: T().BRANCH_MANAGER })).status, 409, "send twice");
    assert.equal(await st(a), "SENT");
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${a}/cancel`, { token: T().BRANCH_MANAGER })).status, 201);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${a}/send`, { token: T().BRANCH_MANAGER })).status, 409, "send a cancelled PO");
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${a}/cancel`, { token: T().BRANCH_MANAGER })).status, 409, "cancel a cancelled PO");
    assert.equal(await st(a), "CANCELLED");
    const b = await mk();
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${b}/cancel`, { token: T().BRANCH_MANAGER })).status, 201, "a draft may be cancelled");
  });
});
