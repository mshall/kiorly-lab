import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/** E27 purchase-order approval tiers: OFF by default (a PO is sent as before); when on, the number of approvers comes from the engine's tiers by total, the creator never counts. */
describe("E27 purchase-order approval tiers", () => {
  let t: TestApp; let lab: Lab; let other: Lab;
  const T = () => lab.tokens;
  let supplierId = ""; let itemId = "";
  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    supplierId = (await call(t, "POST", "/inventory/suppliers", { token: T().BRANCH_MANAGER, body: { name: "Tier Supplier" } })).body.id;
    const item = await t.prisma.inventoryItem.findFirst({ where: { orgId: lab.orgId } });
    itemId = item?.id ?? (await call(t, "POST", "/inventory/items", { token: T().BRANCH_MANAGER, body: { code: "TIER-1", name: "Tier reagent", unit: "box" } })).body.id;
  });
  after(async () => { await t.close(); });

  const po = async (unitCost: number, qty = 1) => {
    const r = await call(t, "POST", "/inventory/purchase-orders", { token: T().BRANCH_MANAGER, body: { supplierId, lines: [{ itemId, qty, unitCost }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };

  it("policy is OFF by default: a PO is sent without approvals, exactly as before", async () => {
    assert.equal((await call(t, "GET", "/inventory/po-approval-policy", { token: T().FINANCE })).body.enabled, false);
    const id = await po(100);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${id}/send`, { token: T().BRANCH_MANAGER })).status, 201);
  });

  it("only po.approve may set the policy; tiers are validated (ascending, open last tier, 1..5 approvers)", async () => {
    assert.equal((await call(t, "PUT", "/inventory/po-approval-policy", { token: T().RECEPTION, body: { enabled: true } })).status, 403);
    assert.equal((await call(t, "PUT", "/inventory/po-approval-policy", { token: T().BRANCH_MANAGER, body: { enabled: true } })).status, 403);
    const bad = await call(t, "PUT", "/inventory/po-approval-policy", { token: T().FINANCE, body: { enabled: true, tiers: [{ upToMinor: 500000, approvers: 1 }, { upToMinor: 400000, approvers: 2 }, { upToMinor: 9007199254740991, approvers: 3 }] } });
    assert.equal(bad.status, 400); assert.equal(bad.body.code, "INVALID_TIERS");
    const noOpen = await call(t, "PUT", "/inventory/po-approval-policy", { token: T().FINANCE, body: { enabled: true, tiers: [{ upToMinor: 500000, approvers: 1 }] } });
    assert.equal(noOpen.status, 400);
    const ok = await call(t, "PUT", "/inventory/po-approval-policy", { token: T().FINANCE, body: { enabled: true } });
    assert.equal(ok.status, 200); assert.equal(ok.body.enabled, true); assert.equal(ok.body.tiers.length, 3, "defaults come from the engine");
  });

  it("small PO needs 1 approval, mid PO 2, large PO 3 (engine default tiers); the creator never counts; one person approves once", async () => {
    const small = await po(100);   // 100.00
    const mid = await po(6000);    // 6000.00 > 5000.00
    const large = await po(60000); // 60000.00 > 50000.00
    assert.equal((await call(t, "GET", `/inventory/purchase-orders/${small}/approvals`, { token: T().FINANCE })).body.required, 1);
    assert.equal((await call(t, "GET", `/inventory/purchase-orders/${mid}/approvals`, { token: T().FINANCE })).body.required, 2);
    assert.equal((await call(t, "GET", `/inventory/purchase-orders/${large}/approvals`, { token: T().FINANCE })).body.required, 3);
    // blocked until approved
    const blocked = await call(t, "POST", `/inventory/purchase-orders/${small}/send`, { token: T().BRANCH_MANAGER });
    assert.equal(blocked.status, 409); assert.equal(blocked.body.code, "PO_APPROVAL_REQUIRED");
    // the creator (branch manager) lacks the permission AND would be refused as the maker
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${small}/approve`, { token: T().BRANCH_MANAGER })).status, 403);
    await t.prisma.purchaseOrder.update({ where: { id: mid }, data: { createdBy: lab.staff.FINANCE.id } });
    const maker = await call(t, "POST", `/inventory/purchase-orders/${mid}/approve`, { token: T().FINANCE });
    assert.equal(maker.status, 403); assert.equal(maker.body.code, "REQUESTER_CANNOT_APPROVE");
    // one approval clears the small PO
    const a1 = await call(t, "POST", `/inventory/purchase-orders/${small}/approve`, { token: T().FINANCE });
    assert.equal(a1.status, 201); assert.equal(a1.body.satisfied, true);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${small}/approve`, { token: T().FINANCE })).status, 409, "the same person cannot approve twice");
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${small}/send`, { token: T().BRANCH_MANAGER })).status, 201);
    // mid PO (created by finance now): owner + director approve, finance cannot
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${mid}/approve`, { token: T().OWNER })).body.remaining, 1);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${mid}/send`, { token: T().BRANCH_MANAGER })).status, 409, "2 needed, 1 given");
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${mid}/approve`, { token: T().LAB_DIRECTOR })).body.satisfied, true);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${mid}/send`, { token: T().BRANCH_MANAGER })).status, 201);
    // large PO needs three people
    await call(t, "POST", `/inventory/purchase-orders/${large}/approve`, { token: T().OWNER });
    await call(t, "POST", `/inventory/purchase-orders/${large}/approve`, { token: T().LAB_DIRECTOR });
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${large}/send`, { token: T().BRANCH_MANAGER })).status, 409);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${large}/approve`, { token: T().FINANCE })).body.satisfied, true);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${large}/send`, { token: T().BRANCH_MANAGER })).status, 201);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "po.approve", entityId: large } }));
  });

  it("only a DRAFT PO can be approved; another organisation's PO is invisible; its policy is independent", async () => {
    const id = await po(50);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${id}/cancel`, { token: T().BRANCH_MANAGER })).status, 201);
    const r = await call(t, "POST", `/inventory/purchase-orders/${id}/approve`, { token: T().FINANCE });
    assert.equal(r.status, 409); assert.equal(r.body.code, "PO_NOT_DRAFT");
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${id}/approve`, { token: other.tokens.FINANCE })).status, 404);
    assert.equal((await call(t, "GET", "/inventory/po-approval-policy", { token: other.tokens.FINANCE })).body.enabled, false);
  });

  it("switching the policy off restores sending without approvals", async () => {
    assert.equal((await call(t, "PUT", "/inventory/po-approval-policy", { token: T().FINANCE, body: { enabled: false } })).status, 200);
    const id = await po(70000);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${id}/send`, { token: T().BRANCH_MANAGER })).status, 201);
  });
});
