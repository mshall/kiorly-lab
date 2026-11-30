import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/** L-P1-11 second half: central procurement across branches and the consolidated accounting summary. Off by default; reuses inventory purchase orders and the finance summary. */
describe("central procurement and consolidated accounting", () => {
  let t: TestApp;
  let lab: Lab;
  let lab2: string, lab3: string;
  let bm2: string, bm3: string;
  let sup: { a: string; b: string };
  let item: { x: string; y: string; z: string; w: string };
  const T = () => lab.tokens;
  const req = (token: string, body: unknown) => call(t, "POST", "/procurement/requests", { token, body });
  before(async () => {
    t = await bootApp(); lab = await makeLab(t);
    lab2 = (await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "Branch Two", code: "B2" } })).id;
    lab3 = (await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "Branch Three", code: "B3" } })).id;
    const mk = async (labId: string, n: string) => { const s = await t.prisma.staffUser.create({ data: { orgId: lab.orgId, email: `${n}@${lab.slug}.test`, displayName: n, role: "BRANCH_MANAGER", labIds: [labId] } }); return t.tokens.signDev({ staffId: s.id, amr: ["pwd", "mfa"] }); };
    bm2 = await mk(lab2, "bm2"); bm3 = await mk(lab3, "bm3");
    const s = (name: string) => t.prisma.supplier.create({ data: { orgId: lab.orgId, name } }).then((x) => x.id);
    sup = { a: await s("Synthetic Supplier A"), b: await s("Synthetic Supplier B") };
    const i = (code: string, supplierId: string | null, o: object = {}) => t.prisma.inventoryItem.create({ data: { orgId: lab.orgId, code, name: `Item ${code}`, supplierId, ...o } }).then((x) => x.id);
    item = { x: await i("PX", sup.a, { avgUnitCost: 10, lastUnitCost: 12 }), y: await i("PY", sup.a, { avgUnitCost: 5 }), z: await i("PZ", sup.b), w: await i("PW", null) };
  });
  after(async () => { await t.close(); });

  it("is OFF by default: requests, the consolidated view and the accounting summary all answer 403 CENTRAL_PROCUREMENT_DISABLED; turning it on needs settings.manage", async () => {
    assert.equal((await call(t, "GET", "/chain-management/settings", { token: T().LAB_DIRECTOR })).body.enabled, false);
    for (const r of [await req(T().BRANCH_MANAGER, { lines: [{ itemId: item.x, qty: 1 }] }), await call(t, "GET", "/procurement/consolidated", { token: T().LAB_DIRECTOR }), await call(t, "GET", "/reports/accounting-consolidated", { token: T().LAB_DIRECTOR }), await call(t, "POST", "/procurement/order", { token: T().LAB_DIRECTOR, body: {} })]) { assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.code, "CENTRAL_PROCUREMENT_DISABLED"); }
    assert.equal((await call(t, "PUT", "/chain-management/settings", { token: T().RECEPTION, body: { enabled: true } })).status, 403);
    assert.equal((await call(t, "PUT", "/chain-management/settings", { token: T().LAB_DIRECTOR, body: { enabled: true } })).body.enabled, true);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "central_procurement.setting" } }));
  });

  let r2: any, r3: any, r4: any;
  it("a branch creates a request for its own branch only; duplicate items merge; unknown items and zero quantities are refused", async () => {
    const c = await req(bm2, { note: "weekly", lines: [{ itemId: item.x, qty: 5 }, { itemId: item.y, qty: 2 }, { itemId: item.x, qty: 1 }] });
    assert.equal(c.status, 201, JSON.stringify(c.body)); r2 = c.body;
    assert.match(r2.number, /^PR-\d{4}-000001$/); assert.equal(r2.status, "DRAFT"); assert.equal(r2.labId, lab2);
    assert.deepEqual(r2.lines.map((l: any) => [l.itemId, l.qty]).sort(), [[item.x, 6], [item.y, 2]].sort());
    assert.equal((await req(bm2, { labId: lab3, lines: [{ itemId: item.x, qty: 1 }] })).status, 403, "another branch");
    assert.equal((await req(bm2, { lines: [{ itemId: "nope", qty: 1 }] })).status, 404);
    assert.equal((await req(bm2, { lines: [{ itemId: item.x, qty: 0 }] })).status, 400);
    assert.equal((await req(bm2, { lines: [] })).status, 400);
    assert.equal((await req(T().RECEPTION, { lines: [{ itemId: item.x, qty: 1 }] })).status, 403, "no inventory.manage");
    r3 = (await req(bm3, { lines: [{ itemId: item.x, qty: 4 }, { itemId: item.z, qty: 3 }] })).body;
    r4 = (await req(bm3, { lines: [{ itemId: item.w, qty: 1 }] })).body;
    assert.equal(r4.number.endsWith("000003"), true);
    // branch managers see only their own branch; the director sees all
    assert.deepEqual((await call(t, "GET", "/procurement/requests", { token: bm2 })).body.map((r: any) => r.id), [r2.id]);
    assert.equal((await call(t, "GET", "/procurement/requests", { token: T().LAB_DIRECTOR })).body.length, 3);
    assert.equal((await call(t, "GET", `/procurement/requests/${r2.id}`, { token: bm3 })).status, 404);
  });

  it("approval: needs submission, needs procurement.approve, never the requester, only once; rejection needs a reason; cancel only by the requester or an approver", async () => {
    const st = (id: string, a: string, token: string, body?: unknown) => call(t, "POST", `/procurement/requests/${id}/${a}`, { token, body: body ?? {} });
    assert.equal((await st(r2.id, "approve", T().FINANCE)).body.code, "PROCUREMENT_ILLEGAL_TRANSITION", "a draft cannot be approved");
    assert.equal((await st(r2.id, "submit", bm3)).status, 404, "another branch cannot submit it");
    for (const r of [r2, r3, r4]) assert.equal((await st(r.id, "submit", r === r2 ? bm2 : bm3)).body.status, "SUBMITTED");
    assert.equal((await st(r2.id, "approve", bm2)).status, 403, "a branch manager cannot approve");
    // the director requests and tries to approve their own request
    const own = (await req(T().LAB_DIRECTOR, { lines: [{ itemId: item.y, qty: 1 }] })).body;
    await st(own.id, "submit", T().LAB_DIRECTOR);
    const self = await st(own.id, "approve", T().LAB_DIRECTOR); assert.equal(self.status, 409); assert.equal(self.body.code, "SELF_APPROVAL_NOT_ALLOWED");
    assert.equal((await st(own.id, "reject", T().LAB_DIRECTOR, { reason: "my own request" })).body.code, "SELF_APPROVAL_NOT_ALLOWED");
    assert.equal((await st(own.id, "cancel", T().LAB_DIRECTOR)).body.status, "CANCELLED", "the requester may cancel");
    assert.equal((await st(r3.id, "cancel", bm2)).status, 404, "another branch's request is invisible");
    // approve: exactly one of three racing approvals wins
    const rs = await Promise.all([st(r2.id, "approve", T().FINANCE), st(r2.id, "approve", T().LAB_DIRECTOR), st(r2.id, "approve", T().OWNER)]);
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.body.code ?? r.status)));
    const a = await call(t, "GET", `/procurement/requests/${r2.id}`, { token: T().LAB_DIRECTOR });
    assert.equal(a.body.status, "APPROVED"); assert.ok(a.body.decidedBy && a.body.decidedBy !== a.body.requestedBy);
    assert.equal((await st(r3.id, "reject", T().FINANCE, { reason: "no" })).status, 400, "a reason of at least five characters");
    assert.equal((await st(r3.id, "approve", T().FINANCE, { note: "ok" })).body.status, "APPROVED");
    assert.equal((await st(r4.id, "approve", T().FINANCE)).body.status, "APPROVED");
    assert.equal((await st(r2.id, "cancel", bm3)).status, 404);
    const rej = (await req(bm3, { lines: [{ itemId: item.y, qty: 9 }] })).body; await st(rej.id, "submit", bm3);
    const rr = await st(rej.id, "reject", T().FINANCE, { reason: "over budget this month" });
    assert.equal(rr.body.status, "REJECTED"); assert.equal(rr.body.decisionNote, "over budget this month");
    assert.equal((await st(rej.id, "approve", T().FINANCE)).status, 409, "a rejected request stays rejected");
    assert.equal(await t.prisma.auditLog.count({ where: { orgId: lab.orgId, action: { in: ["procurement.approve", "procurement.reject", "procurement.cancel", "procurement.submit", "procurement.create"] } } }) >= 12, true);
  });

  it("consolidated view: approved requests of several branches summed per item with the branch split, supplier grouping and estimated cost; read-only", async () => {
    const c = await call(t, "GET", "/procurement/consolidated", { token: T().FINANCE });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const byCode = new Map<string, any>(c.body.items.map((i: any) => [i.code, i]));
    assert.equal(byCode.get("PX").totalQty, 10); assert.deepEqual(byCode.get("PX").byBranch.map((b: any) => [b.branch, b.qty]).sort(), [["Branch Three", 4], ["Branch Two", 6]]);
    assert.equal(byCode.get("PX").estUnitCost, 12); assert.equal(byCode.get("PX").estCost, 120);
    assert.equal(byCode.get("PY").estUnitCost, 5); assert.equal(byCode.get("PY").totalQty, 2);
    assert.equal(byCode.get("PZ").estUnitCost, 0); assert.equal(byCode.get("PW").supplier, null);
    assert.equal(c.body.requests.length, 3);
    assert.equal(c.body.bySupplier.find((s: any) => s.supplier === "Synthetic Supplier A").items, 2);
    assert.equal(c.body.bySupplier.find((s: any) => s.supplierId === null).items, 1);
    assert.equal(c.body.estTotal, 130);
    assert.equal((await call(t, "GET", "/procurement/consolidated", { token: bm2 })).status, 403, "branch managers do not see the chain view");
    assert.equal(await t.prisma.purchaseOrder.count({ where: { orgId: lab.orgId } }), 0, "a view creates nothing");
  });

  it("ordering is all-or-nothing: an item without a supplier stops the run and nothing changes", async () => {
    const r = await call(t, "POST", "/procurement/order", { token: T().LAB_DIRECTOR, body: {} });
    assert.equal(r.status, 422); assert.equal(r.body.code, "ITEM_HAS_NO_SUPPLIER"); assert.deepEqual(r.body.items, ["PW"]);
    assert.equal(await t.prisma.purchaseOrder.count({ where: { orgId: lab.orgId } }), 0);
    assert.equal(await t.prisma.procurementRequest.count({ where: { orgId: lab.orgId, status: "ORDERED" } }), 0);
    assert.equal((await call(t, "POST", "/procurement/order", { token: bm2, body: {} })).status, 403);
    assert.equal((await call(t, "POST", "/procurement/order", { token: T().LAB_DIRECTOR, body: { requestIds: [r2.id, "nope"] } })).body.code, "REQUESTS_NOT_APPROVED");
  });

  it("ordering the other approved requests creates one draft purchase order per supplier with summed quantities, links every line, and cannot be repeated", async () => {
    const r = await call(t, "POST", "/procurement/order", { token: T().LAB_DIRECTOR, body: { requestIds: [r2.id, r3.id] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.purchaseOrders.length, 2);
    const pos = await t.prisma.purchaseOrder.findMany({ where: { orgId: lab.orgId }, include: { lines: true } });
    const a = pos.find((p) => p.supplierId === sup.a)!, b = pos.find((p) => p.supplierId === sup.b)!;
    assert.equal(a.status, "DRAFT"); assert.equal(a.labId, lab.labId, "received at the default (head office) lab");
    assert.deepEqual(a.lines.map((l) => [l.itemId, Number(l.qtyOrdered), Number(l.unitCost)]).sort(), [[item.x, 10, 12], [item.y, 2, 5]].sort());
    assert.equal(Number(a.total), 130); assert.deepEqual(b.lines.map((l) => [l.itemId, Number(l.qtyOrdered)]), [[item.z, 3]]);
    assert.match(a.notes ?? "", /PR-\d{4}-000001/);
    const lines = await t.prisma.procurementRequestLine.findMany({ where: { orgId: lab.orgId, requestId: { in: [r2.id, r3.id] } } });
    assert.ok(lines.every((l) => l.purchaseOrderId === a.id || l.purchaseOrderId === b.id));
    assert.deepEqual((await t.prisma.procurementRequest.findMany({ where: { id: { in: [r2.id, r3.id] } } })).map((x) => x.status), ["ORDERED", "ORDERED"]);
    assert.equal((await t.prisma.procurementRequest.findUniqueOrThrow({ where: { id: r4.id } })).status, "APPROVED", "the unlisted request is untouched");
    // the existing inventory screens see the purchase orders
    assert.equal((await call(t, "GET", `/inventory/purchase-orders/${a.id}`, { token: T().BRANCH_MANAGER })).body.number, a.number);
    assert.equal((await call(t, "POST", "/procurement/order", { token: T().LAB_DIRECTOR, body: { requestIds: [r2.id] } })).body.code, "REQUESTS_NOT_APPROVED", "no double ordering");
    assert.equal((await call(t, "POST", `/procurement/requests/${r2.id}/cancel`, { token: T().LAB_DIRECTOR })).status, 409, "an ordered request cannot be cancelled");
    assert.equal((await call(t, "GET", "/procurement/consolidated", { token: T().FINANCE })).body.items.length, 1, "only the still-approved request remains");
    // another organisation sees none of it
    const other = await makeLab(t);
    await call(t, "PUT", "/chain-management/settings", { token: other.tokens.LAB_DIRECTOR, body: { enabled: true } });
    assert.equal((await call(t, "GET", `/procurement/requests/${r2.id}`, { token: other.tokens.LAB_DIRECTOR })).status, 404);
    assert.equal((await call(t, "POST", `/procurement/requests/${r4.id}/approve`, { token: other.tokens.FINANCE })).status, 404);
    assert.deepEqual((await call(t, "GET", "/procurement/requests", { token: other.tokens.LAB_DIRECTOR })).body, []);
    // purchase orders are commitments once sent: used by the accounting summary below
    await call(t, "POST", `/inventory/purchase-orders/${a.id}/send`, { token: T().LAB_DIRECTOR });
  });

  it("consolidated accounting: branch rows use the finance summary's definitions and reconcile to the organisation total; commissions and send-outs appear once, unallocated; branch users see only their branch", async () => {
    const inv = (labId: string, n: string, subtotal: number) => t.prisma.invoice.create({ data: { orgId: lab.orgId, labId, number: n, status: "ISSUED", currency: "EGP", subtotal, grossSubtotal: subtotal, vatRatePercent: 14, vatTotal: Math.round(subtotal * 14) / 100, total: subtotal * 1.14, issuedAt: new Date(), createdBy: "test" } });
    await inv(lab.labId, "CHN-1", 1000); await inv(lab2, "CHN-2", 400); await inv(lab2, "CHN-3", 100); await inv(lab3, "CHN-4", 250);
    const exp = (token: string, labId: string, amount: number) => call(t, "POST", "/expenses", { token, body: { labId, date: new Date().toISOString().slice(0, 10), category: "RENT", amount } });
    assert.equal((await exp(T().FINANCE, lab.labId, 300)).status, 201); assert.equal((await exp(T().FINANCE, lab2, 120)).status, 201); assert.equal((await exp(T().FINANCE, lab3, 80)).status, 201);
    const s = await call(t, "GET", "/reports/accounting-consolidated", { token: T().FINANCE });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const row = (name: string) => s.body.branches.find((b: any) => b.branch === name);
    assert.equal(row("Test Lab").revenue, 1000); assert.equal(row("Branch Two").revenue, 500); assert.equal(row("Branch Three").revenue, 250);
    assert.equal(row("Branch Two").expenses, 120); assert.equal(row("Branch Two").netBeforeUnallocated, 380); assert.equal(row("Branch Two").marginPercent, 76);
    assert.equal(s.body.totals.revenue, 1750); assert.equal(s.body.totals.expenses, 500);
    assert.deepEqual(s.body.reconciliation, { organisationRevenue: 1750, branchRevenueSum: 1750, difference: 0 });
    assert.equal(s.body.totals.netOperating, 1250, "organisation net = revenue - expenses (no send-out, commission or reagent cost here)");
    assert.deepEqual(s.body.unallocated, { sendOut: 0, referrerCommissions: 0 });
    assert.equal(row("Test Lab").procurementCommitted, 130, "the sent purchase order is a commitment of the receiving branch"); assert.equal(s.body.totals.procurementCommitted, 130);
    // the same figures as the existing finance summary, per branch
    const f = await call(t, "GET", `/finance/summary?labId=${lab2}`, { token: T().FINANCE });
    assert.equal(f.body.revenue, row("Branch Two").revenue); assert.equal(f.body.costs.expenses, row("Branch Two").expenses);
    // a branch manager sees only their branch, and the total is their branch's
    const mine = await call(t, "GET", "/reports/accounting-consolidated", { token: bm2 });
    assert.equal(mine.status, 200); assert.deepEqual(mine.body.branches.map((b: any) => b.branch), ["Branch Two"]); assert.equal(mine.body.totals.revenue, 500);
    assert.equal((await call(t, "GET", "/reports/accounting-consolidated", { token: T().TECHNOLOGIST })).status, 403);
    assert.equal((await call(t, "GET", "/reports/accounting-consolidated?from=nonsense", { token: T().FINANCE })).status >= 400, true);
  });

  it("switching it off hides everything and deletes nothing", async () => {
    await call(t, "PUT", "/chain-management/settings", { token: T().LAB_DIRECTOR, body: { enabled: false } });
    assert.equal((await call(t, "GET", "/procurement/requests", { token: T().LAB_DIRECTOR })).status, 403);
    assert.equal((await call(t, "GET", "/reports/accounting-consolidated", { token: T().FINANCE })).status, 403);
    assert.equal(await t.prisma.procurementRequest.count({ where: { orgId: lab.orgId } }) >= 5, true);
    assert.equal((await call(t, "GET", "/inventory/purchase-orders", { token: T().LAB_DIRECTOR })).status, 200, "the purchase orders stay in the inventory screens");
  });
});
