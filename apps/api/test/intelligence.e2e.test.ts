import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";

/** V4.2 Financial Intelligence and Command Center read models: provenance on every metric, unknown stays unknown, scoped by organisation and role. */
describe("lab financial intelligence and command center", () => {
  let t: TestApp, lab: Lab, other: Lab, orderId: string;
  const get = (path: string, l: Lab = lab, role: keyof Lab["tokens"] = "OWNER") => call(t, "GET", path, { token: l.tokens[role] });
  const metric = (body: { metrics: { id: string }[] }, id: string) => body.metrics.find((m) => m.id === id) as unknown as Record<string, any>;

  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    const f = await makeOrder(t, lab, ["GLU"]); orderId = f.orderId; await toProcessing(t, lab, f);
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId } });
    const r = await call(t, "POST", "/results", { token: lab.tokens.TECHNOLOGIST, body: { orderItemId: item.id, analyteId: lab.analytes.GLU, instrumentId: lab.instruments.bench, value: 90 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const inv = await call(t, "POST", `/orders/${orderId}/invoice`, { token: lab.tokens.OWNER, body: {} });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
  });
  after(async () => { await t.close(); });

  it("every metric carries formula, basis, source, period, freshness, kind and coverage", async () => {
    const r = await get("/finance/intelligence");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.metrics.length >= 11);
    for (const m of r.body.metrics) {
      for (const k of ["formula", "basis", "source", "period", "kind", "coverage", "unit"]) assert.ok(m[k] != null, `${m.id}.${k}`);
      assert.ok("freshness" in m && "currency" in m);
      assert.equal(m.value == null, m.kind === "UNKNOWN", `${m.id}: an unknown value says so`);
    }
    assert.ok(metric(r.body, "revenue.booked").value > 0);
    assert.equal(metric(r.body, "cash.collected").value, 0, "nothing was paid: a real zero");
    assert.equal(metric(r.body, "receivables.open").value > 0, true);
  });

  it("a test run with no recorded reagent cost makes reagent cost, cost per test and margin unknown, never zero", async () => {
    const r = await get("/finance/intelligence");
    for (const id of ["cost.reagents", "margin.gross"]) assert.deepEqual([metric(r.body, id).value, metric(r.body, id).kind], [null, "UNKNOWN"], id);
    assert.equal(metric(r.body, "instrument.utilisation").value, null);
    const per = await get("/finance/intelligence/cost.per_test");
    assert.equal(per.body.rows.find((x: any) => x.code === "GLU").costPerRunMinor, null);
  });

  it("a costed consumption makes the cost known and traceable to its source rows", async () => {
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId } });
    const inv = await t.prisma.inventoryItem.create({ data: { orgId: lab.orgId, code: "RG1", name: "Reagent", category: "REAGENT", unit: "test" } });
    await t.prisma.stockMovement.create({ data: { orgId: lab.orgId, labId: lab.labId, itemId: inv.id, type: "CONSUMPTION", qty: -2, unitCost: 3.5, refType: "RUN", refId: `item:${item.id}`, createdBy: "test" } });
    const r = await get("/finance/intelligence");
    assert.equal(metric(r.body, "cost.reagents").value, 700);
    const revenue = metric(r.body, "revenue.booked").value;
    assert.equal(metric(r.body, "margin.gross").value, revenue - 700);
    const rows = (await get("/finance/intelligence/cost.reagents")).body.rows;
    assert.equal(rows.reduce((a: number, x: any) => a + x.amountMinor, 0), 700);
    const per = (await get("/finance/intelligence/cost.per_test")).body.rows.find((x: any) => x.code === "GLU");
    assert.deepEqual([per.runs, per.costPerRunMinor], [1, 700]);
  });

  it("repeat testing cost is a real zero when nothing was rerun", async () => {
    const m = metric((await get("/finance/intelligence")).body, "cost.repeat");
    assert.deepEqual([m.value, m.kind], [0, "ACTUAL"]);
  });

  it("is scoped to the organisation and the role", async () => {
    const o = await get("/finance/intelligence", other);
    assert.equal(metric(o.body, "revenue.booked").value, 0);
    assert.equal((await get("/finance/intelligence/revenue.booked", other)).body.rows.length, 0);
    assert.equal((await get("/finance/intelligence", lab, "TECHNOLOGIST")).status, 403);
    assert.equal((await get("/finance/intelligence?from=2026-12-02&to=2026-12-01")).body.code, "PERIOD_INVALID");
    assert.equal((await get("/finance/intelligence/nope")).body.code, "METRIC_UNKNOWN");
  });

  it("money on the dashboard is only for roles that may read billing", async () => {
    assert.ok("paymentsToday" in (await get("/dashboard")).body);
    const tech = await get("/dashboard", lab, "TECHNOLOGIST");
    assert.equal(tech.status, 200);
    assert.ok(!("paymentsToday" in tech.body));
  });

  it("command center lists specimens that still need a person", async () => {
    const items = (await get("/command-center", lab, "TECHNOLOGIST")).body.items;
    for (const id of ["specimen.awaiting_collection", "specimen.in_transit", "specimen.rejected_open", "analyzer.failed_7d", "reagent.low_stock", "equipment.gateway_silent", "orders.awaiting_result", "orders.awaiting_validation", "orders.awaiting_release"]) assert.equal(typeof items.find((i: any) => i.id === id).count, "number", id);
  });

  it("command center counts what needs a person, per organisation, without patient data", async () => {
    await t.prisma.unmatchedResult.create({ data: { orgId: lab.orgId, instrumentId: lab.instruments.hl7, messageId: "m", specimenBarcode: "X", testCode: "GLU" } });
    const r = await get("/command-center", lab, "TECHNOLOGIST");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.items.find((i: any) => i.id === "analyzer.unmatched").count, 1);
    assert.ok(!JSON.stringify(r.body).includes("Amira"));
    assert.equal((await get("/command-center", other)).body.items.find((i: any) => i.id === "analyzer.unmatched").count, 0);
  });

  it("a person's layout reorders and hides, never hides a critical item, and is theirs alone", async () => {
    const put = (body: object, role = "TECHNOLOGIST") => call(t, "PUT", "/command-center/layout", { token: lab.tokens[role as keyof Lab["tokens"]], body });
    const read = async (role = "TECHNOLOGIST") => (await get("/command-center", lab, role as never)).body.items as Array<{ id: string; hidden: boolean }>;
    assert.equal((await put({ hidden: ["critical.unacknowledged"] })).body.code, "LAYOUT_INVALID");
    assert.equal((await put({ order: ["nope"] })).body.code, "LAYOUT_INVALID");
    assert.equal((await put({ order: ["qc.blocked"], hidden: ["reagent.expiring_30d"] })).status, 200);
    const mine = await read();
    assert.equal(mine[0]!.id, "qc.blocked");
    assert.equal(mine.find((i) => i.id === "reagent.expiring_30d")!.hidden, true);
    assert.equal((await read("OWNER"))[0]!.id, "critical.unacknowledged");
    assert.equal((await put({})).status, 200);
    assert.equal((await read())[0]!.id, "critical.unacknowledged");
  });
});
