import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/** E24 price-list approval: OFF by default (price writes as before); when on, a price change is parked and a different person applies it. */
describe("E24 price-list approval (maker-checker)", () => {
  let t: TestApp; let lab: Lab; let other: Lab; let listId = ""; let testId = "";
  const T = () => lab.tokens;
  const current = async () => (await t.prisma.priceListItem.findMany({ where: { orgId: lab.orgId, priceListId: listId, testId, effectiveTo: null } }));
  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    listId = (await call(t, "POST", "/price-lists", { token: T().BRANCH_MANAGER, body: { name: "Approval list" } })).body.id;
    testId = (await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: lab.orgId } })).id;
  });
  after(async () => { await t.close(); });
  const put = (token: string, amount: number) => call(t, "PUT", `/price-lists/${listId}/prices`, { token, body: { testId, amount } });

  it("policy OFF by default: a price is written immediately, exactly as before", async () => {
    assert.deepEqual((await call(t, "GET", "/price-approvals/policy", { token: T().FINANCE })).body, { enabled: false });
    const r = await put(T().BRANCH_MANAGER, 100);
    assert.equal(r.status, 200); assert.equal(r.body.pendingApproval, undefined);
    assert.equal(Number((await current())[0]!.amount), 100);
  });

  it("only price.approve switches the policy on", async () => {
    assert.equal((await call(t, "PUT", "/price-approvals/policy", { token: T().RECEPTION, body: { enabled: true } })).status, 403);
    assert.equal((await call(t, "PUT", "/price-approvals/policy", { token: T().TECHNOLOGIST, body: { enabled: true } })).status, 403);
    assert.equal((await call(t, "PUT", "/price-approvals/policy", { token: T().FINANCE, body: { enabled: true } })).body.enabled, true);
  });

  it("policy ON: the price change is parked, the live price does not move, the requester cannot approve, a different person can", async () => {
    const p = await put(T().BRANCH_MANAGER, 150);
    assert.equal(p.status, 200); assert.equal(p.body.pendingApproval, true);
    assert.equal(Number((await current())[0]!.amount), 100, "live price untouched by a request");
    const self = await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/approve`, { token: T().BRANCH_MANAGER });
    assert.equal(self.status, 403); assert.equal(self.body.code, "REQUESTER_CANNOT_APPROVE");
    assert.equal((await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/approve`, { token: T().RECEPTION })).status, 403, "no permission");
    const ok = await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/approve`, { token: T().FINANCE });
    assert.equal(ok.status, 201); assert.equal(ok.body.state, "APPROVED");
    const cur = await current(); assert.equal(cur.length, 1); assert.equal(Number(cur[0]!.amount), 150);
    assert.equal((await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/approve`, { token: T().OWNER })).status, 409, "decided once");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "price.change_approved", entityId: p.body.requestId } }));
  });

  it("reject leaves the price alone; a rejected request cannot be approved; other organisations see nothing", async () => {
    const p = await put(T().FINANCE, 999);
    assert.equal((await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/reject`, { token: T().BRANCH_MANAGER })).body.state, "REJECTED");
    assert.equal((await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/approve`, { token: T().OWNER })).status, 409);
    assert.equal(Number((await current())[0]!.amount), 150);
    assert.equal((await call(t, "GET", "/price-approvals/requests", { token: other.tokens.FINANCE })).body.length, 0);
    assert.equal((await call(t, "POST", `/price-approvals/requests/${p.body.requestId}/approve`, { token: other.tokens.OWNER })).status, 404);
    assert.equal((await call(t, "GET", "/price-approvals/requests?state=PENDING", { token: T().FINANCE })).body.length, 0);
  });

  it("policy OFF again restores direct writes", async () => {
    await call(t, "PUT", "/price-approvals/policy", { token: T().FINANCE, body: { enabled: false } });
    assert.equal((await put(T().BRANCH_MANAGER, 175)).body.pendingApproval, undefined);
    assert.equal(Number((await current())[0]!.amount), 175);
  });
});
