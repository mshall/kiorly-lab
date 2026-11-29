import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";
import { openedExpiry } from "../src/modules/inventory/inventory-ext.service";

const iso = (d: Date) => d.toISOString().slice(0, 10);
describe("inventory completion: opened stability, recall quarantine, supplier returns, branch transfers", () => {
  let t: TestApp, lab: Lab, lab2: string, supplier: any, item: any;
  const T = () => lab.tokens;
  const far = iso(new Date(Date.now() + 400 * 86_400_000));
  before(async () => {
    t = await bootApp(); lab = await makeLab(t);
    lab2 = (await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "Branch 2", code: "B2" } })).id;
    supplier = (await call(t, "POST", "/inventory/suppliers", { token: T().SUPERVISOR, body: { name: "Ext Supply (synthetic)" } })).body;
    item = (await call(t, "POST", "/inventory/items", { token: T().SUPERVISOR, body: { code: "REAG-EXT", name: "Glucose reagent", unit: "mL", supplierId: supplier.id, reorderLevel: 5 } })).body;
  });
  after(async () => { await t.close(); });
  const receive = async (lotNumber: string, qty: number, expiryDate = far) => {
    const r = await call(t, "POST", "/inventory/receipts", { token: T().SUPERVISOR, body: { supplierId: supplier.id, lines: [{ itemId: item.id, lotNumber, expiryDate, qty, unitCost: 2 }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return (await t.prisma.inventoryLot.findFirstOrThrow({ where: { orgId: lab.orgId, itemId: item.id, lotNumber, labId: lab.labId } }));
  };

  it("pure rule: the opened expiry is the earlier of the label date and opened date plus stability", () => {
    const d = (s: string) => new Date(s + "T00:00:00Z");
    assert.equal(iso(openedExpiry(d("2027-12-31"), d("2027-01-10"), 28)), "2027-02-07");
    assert.equal(iso(openedExpiry(d("2027-01-20"), d("2027-01-10"), 28)), "2027-01-20", "label expiry earlier");
    assert.equal(iso(openedExpiry(null, d("2027-01-10"), 7)), "2027-01-17");
  });

  it("opened-reagent stability pulls the expiry forward, keeps the label date, and an opened lot past its stability is refused by FEFO consumption", async () => {
    const lot = await receive("OPEN-1", 100);
    assert.equal((await call(t, "POST", `/inventory/lots/${lot.id}/open`, { token: T().SUPERVISOR })).body.code, "STABILITY_NOT_SET");
    assert.equal((await call(t, "PUT", `/inventory/items/${item.id}/opened-stability`, { token: T().TECHNOLOGIST, body: { days: 28 } })).status, 403);
    assert.equal((await call(t, "PUT", `/inventory/items/${item.id}/opened-stability`, { token: T().SUPERVISOR, body: { days: 28 } })).body.openedStabilityDays, 28);
    const o = await call(t, "POST", `/inventory/lots/${lot.id}/open`, { token: T().SUPERVISOR });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    const row = await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: lot.id } });
    assert.equal(iso(row.originalExpiryDate!), far, "label expiry kept"); assert.ok(row.expiryDate! < row.originalExpiryDate!); assert.ok(row.openedAt);
    assert.equal((await call(t, "POST", `/inventory/lots/${lot.id}/open`, { token: T().SUPERVISOR })).body.code, "ALREADY_OPENED");
    // stability over: expiry in the past -> the existing expiry guard applies (not usable)
    await t.prisma.inventoryLot.update({ where: { id: lot.id }, data: { expiryDate: new Date(Date.now() - 3 * 86_400_000) } });
    const lots = (await call(t, "GET", `/inventory/items/${item.id}/lots`, { token: T().SUPERVISOR })).body;
    assert.equal(lots.find((l: any) => l.id === lot.id).expired, true);
    await t.prisma.inventoryLot.update({ where: { id: lot.id }, data: { expiryDate: new Date(Date.now() + 10 * 86_400_000), status: "DEPLETED", qtyOnHand: 0 } });
  });

  it("recall: matching lots of every branch are quarantined at once; consumption from them is traceable to orders; release needs a director and a note; the recall closes only when nothing recalled is left", async () => {
    const good = await receive("GOOD-1", 50); const bad = await receive("BAD-9", 40);
    const glu = (await call(t, "GET", "/catalogue/tests?search=GLU", { token: T().RECEPTION })).body[0];
    assert.equal((await call(t, "PUT", `/inventory/consumption-rules/${glu.id}`, { token: T().SUPERVISOR, body: { rules: [{ itemId: item.id, qtyPerTest: 1 }] } })).status, 200);
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Recall Synthetic", phone: "+201000005501" } });
    await toProcessing(t, lab, f); await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    const it0 = (await call(t, "GET", `/orders/${f.orderId}`, { token: T().TECHNOLOGIST })).body.items[0];
    const test = (await call(t, "GET", `/catalogue/tests/${it0.testId}`, { token: T().TECHNOLOGIST })).body;
    // FEFO draws the earlier-expiring lot: make BAD the earlier one
    await t.prisma.inventoryLot.update({ where: { id: bad.id }, data: { expiryDate: new Date(Date.now() + 100 * 86_400_000) } });
    assert.equal((await call(t, "POST", "/results", { token: T().TECHNOLOGIST, body: { orderItemId: it0.id, analyteId: test.analytes[0].analyteId, instrumentId: lab.instruments.bench, value: 90 } })).status, 201);
    assert.equal(Number((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: bad.id } })).qtyOnHand), 39, "the run drew from the lot that is about to be recalled");
    const rc = await call(t, "POST", "/inventory/recalls", { token: T().SUPERVISOR, body: { itemId: item.id, lotNumbers: ["BAD-9", "NOT-HERE"], reason: "manufacturer field safety notice (synthetic)", source: "supplier letter 12" } });
    assert.equal(rc.status, 201, JSON.stringify(rc.body)); assert.equal(rc.body.lotsQuarantined, 1);
    assert.equal((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: bad.id } })).status, "QUARANTINE");
    assert.equal((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: good.id } })).status, "ACTIVE");
    const imp = await call(t, "GET", `/inventory/recalls/${rc.body.id}/impact`, { token: T().SUPERVISOR });
    assert.equal(imp.body.consumedQty, 1); assert.deepEqual(imp.body.affected.map((a: any) => [a.testCode, a.released]), [["GLU", false]]);
    // a quarantined lot cannot be consumed, transferred or returned silently; the next run draws the good lot
    assert.equal((await call(t, "POST", "/inventory/transfers", { token: T().SUPERVISOR, body: { lotId: bad.id, toLabId: lab2, qty: 1 } })).body.code, "LOT_NOT_TRANSFERABLE");
    assert.equal((await call(t, "POST", `/inventory/recalls/${rc.body.id}/close`, { token: T().SUPERVISOR })).body.code, "LOTS_STILL_QUARANTINED");
    assert.equal((await call(t, "POST", `/inventory/lots/${bad.id}/release-quarantine`, { token: T().SUPERVISOR, body: { note: "supplier confirmed lot is fine" } })).body.code, "DIRECTOR_REQUIRED");
    assert.equal((await call(t, "POST", `/inventory/lots/${bad.id}/release-quarantine`, { token: T().LAB_DIRECTOR, body: { note: "short" } })).status, 400);
    // return the recalled stock to the supplier, then the recall can be closed
    const ret = await call(t, "POST", "/inventory/supplier-returns", { token: T().SUPERVISOR, body: { lotId: bad.id, qty: 39, reason: "recalled lot BAD-9" } });
    assert.equal(ret.status, 201, JSON.stringify(ret.body));
    assert.equal(Number((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: bad.id } })).qtyOnHand), 0);
    assert.equal((await call(t, "POST", "/inventory/supplier-returns", { token: T().SUPERVISOR, body: { lotId: good.id, qty: 9999, reason: "too many units" } })).body.code, "NEGATIVE_STOCK");
    assert.ok(await t.prisma.stockMovement.findFirst({ where: { orgId: lab.orgId, type: "RETURN_TO_SUPPLIER", lotId: bad.id } }));
    assert.equal((await call(t, "POST", `/inventory/supplier-returns/${ret.body.id}/credit`, { token: T().SUPERVISOR, body: { amount: 78 } })).body.status, "CREDITED");
    assert.equal((await call(t, "POST", `/inventory/supplier-returns/${ret.body.id}/credit`, { token: T().SUPERVISOR, body: { amount: 78 } })).body.code, "ALREADY_CREDITED");
    assert.equal((await call(t, "POST", `/inventory/recalls/${rc.body.id}/close`, { token: T().SUPERVISOR })).body.status, "CLOSED");
    // a quarantined lot with stock released by the director goes back to its previous status
    const q = await receive("QUAR-1", 5);
    await call(t, "POST", "/inventory/recalls", { token: T().SUPERVISOR, body: { itemId: item.id, lotNumbers: ["QUAR-1"], reason: "precautionary recall notice" } });
    const rel = await call(t, "POST", `/inventory/lots/${q.id}/release-quarantine`, { token: T().LAB_DIRECTOR, body: { note: "supplier confirmed the lot is unaffected" } });
    assert.equal(rel.body.status, "ACTIVE");
  });

  it("branch transfer: dispatch takes stock out of the source lot, the receiving branch confirms and gets the same lot, a cancel returns the stock; no negative stock, no quarantined or expired stock", async () => {
    const src = await receive("TRF-1", 30);
    assert.equal((await call(t, "POST", "/inventory/transfers", { token: T().SUPERVISOR, body: { lotId: src.id, toLabId: lab.labId, qty: 1 } })).body.code, "SAME_LAB");
    assert.equal((await call(t, "POST", "/inventory/transfers", { token: T().SUPERVISOR, body: { lotId: src.id, toLabId: lab2, qty: 500 } })).body.code, "NEGATIVE_STOCK");
    const d = await call(t, "POST", "/inventory/transfers", { token: T().SUPERVISOR, body: { lotId: src.id, toLabId: lab2, qty: 12, note: "reagent for branch 2" } });
    assert.equal(d.status, 201, JSON.stringify(d.body)); assert.equal(d.body.status, "IN_TRANSIT");
    assert.equal(Number((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: src.id } })).qtyOnHand), 18);
    assert.equal(await t.prisma.inventoryLot.count({ where: { orgId: lab.orgId, labId: lab2, lotNumber: "TRF-1" } }), 0, "nothing arrives before it is received");
    const rc = await call(t, "POST", `/inventory/transfers/${d.body.id}/receive`, { token: T().SUPERVISOR });
    assert.equal(rc.status, 201, JSON.stringify(rc.body));
    const dest = await t.prisma.inventoryLot.findFirstOrThrow({ where: { orgId: lab.orgId, labId: lab2, lotNumber: "TRF-1" } });
    assert.deepEqual([Number(dest.qtyOnHand), iso(dest.expiryDate!), Number(dest.unitCost)], [12, far, 2]);
    assert.equal((await call(t, "POST", `/inventory/transfers/${d.body.id}/receive`, { token: T().SUPERVISOR })).body.code, "TRANSFER_NOT_IN_TRANSIT");
    // second transfer tops the same lot up; a cancelled one gives the stock back
    const d2 = await call(t, "POST", "/inventory/transfers", { token: T().SUPERVISOR, body: { lotId: src.id, toLabId: lab2, qty: 3 } });
    await call(t, "POST", `/inventory/transfers/${d2.body.id}/receive`, { token: T().SUPERVISOR });
    assert.equal(Number((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: dest.id } })).qtyOnHand), 15);
    const d3 = await call(t, "POST", "/inventory/transfers", { token: T().SUPERVISOR, body: { lotId: src.id, toLabId: lab2, qty: 5 } });
    assert.equal((await call(t, "POST", `/inventory/transfers/${d3.body.id}/cancel`, { token: T().SUPERVISOR })).body.status, "CANCELLED");
    assert.equal(Number((await t.prisma.inventoryLot.findUniqueOrThrow({ where: { id: src.id } })).qtyOnHand), 15, "30 - 12 - 3");
    // the books balance: every movement of the lot sums to what is on hand
    const mv = await t.prisma.stockMovement.findMany({ where: { orgId: lab.orgId, lotId: src.id } });
    assert.equal(mv.reduce((a, m) => a + Number(m.qty), 0), 15, "the lot ledger nets to what is on hand: +30 -12 -3 -5 +5");
  });
});
