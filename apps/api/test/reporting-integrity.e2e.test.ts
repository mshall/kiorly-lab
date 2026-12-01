import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ledger as L } from "@kiorex/engines/testkit";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/** E49 reporting integrity: report totals equal the source rows, one organisation never counts another's, and a lab-restricted user cannot widen a report to another lab. */
describe("E49 reporting integrity", () => {
  let t: TestApp; let a: Lab; let b: Lab; let lab2 = "";
  const day = new Date().toISOString().slice(0, 10);
  const report = (lab: Lab, kind: string, role: "OWNER" | "BRANCH_MANAGER" = "OWNER", q = "") => call(t, "GET", `/analytics/reports/${kind}?from=${day}&to=${day}${q}`, { token: lab.tokens[role] });

  before(async () => {
    t = await bootApp(); a = await makeLab(t); b = await makeLab(t);
    lab2 = (await t.prisma.lab.create({ data: { orgId: a.orgId, name: "Second branch", code: "L2" } })).id;
    // three invoiced orders in lab 1, one in lab 2, one order in organisation B
    for (let i = 0; i < 3; i++) await invoiced(a, ["GLU"], `A1-${i}`);
    const o2 = await invoiced(a, ["GLU", "TSH"], "A2");
    await t.prisma.labOrder.update({ where: { id: o2 }, data: { labId: lab2 } });
    await t.prisma.invoice.updateMany({ where: { orderId: o2 }, data: { labId: lab2 } });
    await invoiced(b, ["GLU"], "B1");
  });
  after(async () => { await t.close(); });

  async function invoiced(lab: Lab, codes: string[], name: string) {
    const f = await makeOrder(t, lab, codes, { patient: { fullName: `Rep ${name}`, dateOfBirth: "1990-01-01", sex: "F", phone: `+2010${Math.floor(Math.random() * 1e7).toString().padStart(7, "0")}` } });
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: lab.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    return f.orderId;
  }

  it("order volume totals equal the order and item rows of the period", async () => {
    const r = (await report(a, "volume-by-day")).body;
    const orders = await t.prisma.labOrder.findMany({ where: { orgId: a.orgId, status: { not: "CANCELLED" } }, include: { _count: { select: { items: true } } } });
    assert.equal(r.totals.orders, orders.length);
    assert.equal(r.totals.tests, orders.reduce((s, o) => s + o._count.items, 0));
  });

  it("revenue by branch equals the invoice rows exactly (exact decimals), per branch and in total", async () => {
    const r = (await report(a, "revenue-by-branch")).body;
    const inv = await t.prisma.invoice.findMany({ where: { orgId: a.orgId, status: { not: "VOID" } } });
    assert.equal(r.totals.invoices, inv.length);
    assert.ok(L.eq(L.sum(r.rows.map((x: any) => x.total)), L.sum(inv.map((i) => String(i.total)))), "sum of branch totals = sum of invoice totals");
    const byLab = (id: string) => L.sum(inv.filter((i) => i.labId === id).map((i) => String(i.total)));
    assert.equal(r.rows.length, 2, "two branches have revenue");
    const lab1 = (await t.prisma.lab.findFirstOrThrow({ where: { orgId: a.orgId, id: { not: lab2 } } })).id;
    assert.ok(L.eq(r.rows.find((x: any) => x.branch === "Test Lab").total, byLab(lab1)));
    assert.ok(L.eq(r.rows.find((x: any) => x.branch === "Second branch").total, byLab(lab2)));
  });

  it("one organisation never counts another's rows: B's reports hold only B's single order and invoice", async () => {
    assert.equal((await report(b, "volume-by-day")).body.totals.orders, 1);
    assert.equal((await report(b, "revenue-by-branch")).body.totals.invoices, 1);
    const grid = (await report(b, "revenue-by-branch")).body.rows;
    assert.ok(!JSON.stringify(grid).includes("Second branch"));
  });

  it("a lab-restricted user sees only their lab and cannot widen the report to another lab (was possible via ?labId=)", async () => {
    const lab1 = (await t.prisma.lab.findFirstOrThrow({ where: { orgId: a.orgId, id: { not: lab2 } } })).id;
    await t.prisma.staffUser.update({ where: { id: a.staff.BRANCH_MANAGER.id }, data: { labIds: [lab1] } });
    const own = (await report(a, "volume-by-day", "BRANCH_MANAGER")).body;
    assert.equal(own.totals.orders, await t.prisma.labOrder.count({ where: { orgId: a.orgId, labId: lab1, status: { not: "CANCELLED" } } }));
    const widen = await report(a, "volume-by-day", "BRANCH_MANAGER", `&labId=${lab2}`);
    assert.equal(widen.status, 403); assert.equal(widen.body.code, "LAB_NOT_ALLOWED");
    assert.equal((await report(a, "revenue-by-branch", "BRANCH_MANAGER", `&labId=${lab2}`)).status, 403);
    assert.equal((await report(a, "volume-by-day", "BRANCH_MANAGER", `&labId=${lab1}`)).status, 200, "their own lab is fine");
    // an unrestricted role may pick any lab of its own organisation, never another organisation's
    assert.equal((await report(a, "volume-by-day", "OWNER", `&labId=${lab2}`)).body.totals.orders, 1);
    const foreign = (await report(b, "volume-by-day", "OWNER", `&labId=${lab2}`)).body;
    assert.equal(foreign.totals.orders, 0, "B asking for A's lab id gets nothing");
    await t.prisma.staffUser.update({ where: { id: a.staff.BRANCH_MANAGER.id }, data: { labIds: [] } });
  });
});
