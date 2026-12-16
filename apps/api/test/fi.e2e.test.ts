// Shared Financial Intelligence in Lab: flag OFF, roles, tenant scoping, reconciliation with Lab's own figure, and one action through its whole life. Synthetic data.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { FiService } from "../src/modules/business/fi.service";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { localDay } from "../src/common/business-time";

const on = (t: TestApp) => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.financial_intelligence", launchLocked: true, gateSatisfied: true }, { key: "lab.module" }] as never });
// The clinic's calendar day (Egypt, Africa/Cairo), not the UTC date: near UTC midnight the invoice's
// local day is already tomorrow, and querying the UTC date returns no revenue (CI run 49664120384).
const today = localDay(new Date(), "Africa/Cairo");

describe("shared financial intelligence", () => {
  let t: TestApp; let lab: Lab; let other: Lab; let orderId: string;
  const q = `/fi/command-center?from=${today}&to=${today}`;
  const metric = (r: { body: any }, id: string) => r.body.sections.howIsBusiness.find((m: any) => m.id === id);
  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    orderId = (await makeOrder(t, lab, ["CBC"])).orderId;
    const inv = await call(t, "POST", `/orders/${orderId}/invoice`, { token: lab.tokens.RECEPTION, body: {} });
    assert.ok(inv.status === 201 || inv.status === 200 || (await t.prisma.invoice.count({ where: { orgId: lab.orgId } })) > 0, JSON.stringify(inv.body));
  });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });

  it("is OFF by default: every route answers FEATURE_DISABLED", async () => {
    t.flags.setSnapshot(null);
    for (const [m, p] of [["GET", q], ["GET", "/fi/actions"], ["POST", "/fi/refresh"]] as const) {
      const r = await call(t, m, p, { token: lab.tokens.OWNER, ...(m === "POST" ? { body: {} } : {}) });
      assert.deepEqual([r.status, r.body.code], [403, "FEATURE_DISABLED"], p);
    }
  });

  it("is for owner, director, manager and finance only, and never for another organisation's branch", async () => {
    on(t);
    for (const role of ["RECEPTION", "TECHNOLOGIST", "PHLEBOTOMIST", "AUTHORIZED_SIGNATORY", "SUPERVISOR"] as const) assert.equal((await call(t, "GET", q, { token: lab.tokens[role] })).status, 403, role);
    for (const role of ["OWNER", "LAB_DIRECTOR", "BRANCH_MANAGER", "FINANCE"] as const) assert.equal((await call(t, "GET", q, { token: lab.tokens[role] })).status, 200, role);
    assert.equal((await call(t, "GET", `${q}&branch=${other.labId}`, { token: lab.tokens.OWNER })).status, 403);
  });

  it("reconciles with Lab's own booked revenue, shows another organisation nothing, and says what it was not given", async () => {
    on(t);
    const own = await call(t, "GET", `/finance/intelligence?from=${today}&to=${today}`, { token: lab.tokens.OWNER });
    const booked = own.body.metrics.find((m: any) => m.id === "revenue.booked").value;
    assert.ok(booked > 0, "the order was invoiced");
    const r = await call(t, "GET", `${q}&locale=ar`, { token: lab.tokens.OWNER });
    assert.equal(r.body.dir, "rtl");
    assert.equal(metric(r, "FI.REV.NET").valueMinor, booked, "revenue less discounts and refunds equals Lab's own figure");
    assert.equal(metric(r, "FI.PROFIT.NET").valueMinor, null, "net profit needs every cost; it is not guessed");
    assert.equal(metric(r, "FI.CASH.BALANCE").status, "UNSUPPORTED");
    assert.ok(r.body.notChecked.length > 0, "unsupplied sources are listed as not checked");
    const o = await call(t, "GET", q, { token: other.tokens.OWNER });
    assert.ok(o.body.sections.howIsBusiness.every((m: any) => !m.valueMinor));
    assert.ok(!JSON.stringify(r.body).includes("Amira"));
  });

  it("finds a claim the payer has not settled 30 days after it was sent, and leaves a recent one alone", async () => {
    on(t);
    const claim = (claimId: string, daysAgo: number) => t.prisma.insuranceClaim.create({ data: { orgId: other.orgId, claimId, idempotencyKey: claimId, patientId: "p", payerRef: "payer", status: "SUBMITTED", currency: "EGP", totalMinor: 5000, data: { history: [{ status: "SUBMITTED", at: new Date(Date.now() - daysAgo * 86_400_000).toISOString() }] } } });
    await claim("late", 45); await claim("recent", 2);
    const r = await call(t, "GET", q, { token: other.tokens.OWNER });
    const text = JSON.stringify(r.body);
    assert.ok(!r.body.notChecked.includes("CLAIM_LATE"), JSON.stringify(r.body.notChecked));
    assert.ok(text.includes('"late"') && !text.includes('"recent"'), "only the overdue claim is evidence");
    await t.prisma.insuranceClaim.deleteMany({ where: { orgId: other.orgId } });
  });

  it("files one action per finding even in parallel, and walks it with maker-checker, versions and permissions", async () => {
    on(t);
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId } });
    await t.prisma.orderItem.update({ where: { id: item.id }, data: { status: "RELEASED" } });
    await t.prisma.invoice.updateMany({ where: { orgId: lab.orgId, orderId }, data: { status: "VOID" } });
    const url = `/fi/refresh?from=${today}&to=${today}`;
    const rs = await Promise.all([1, 2, 3].map(() => call(t, "POST", url, { token: lab.tokens.OWNER, body: {} })));
    assert.deepEqual(rs.map((r) => r.status), [201, 201, 201], JSON.stringify(rs[0]!.body));
    const list = await call(t, "GET", "/fi/actions", { token: lab.tokens.FINANCE });
    assert.equal(list.body.items.length, 1);
    assert.equal((await call(t, "GET", "/fi/actions", { token: other.tokens.OWNER })).body.items.length, 0);
    let a = list.body.items[0];
    const run = (token: string, command: object, version = a.version) => call(t, "POST", `/fi/actions/${a.id}/commands`, { token, body: { command, expectedVersion: version } });
    const step = async (token: string, command: object) => { const r = await run(token, command); assert.equal(r.status, 201, JSON.stringify(r.body)); a = r.body; };
    assert.equal((await run(other.tokens.OWNER, { type: "investigate" })).status, 404);
    await step(lab.tokens.FINANCE, { type: "investigate" });
    assert.equal((await run(lab.tokens.OWNER, { type: "analyze", facts: ["f"], causes: [] }, 1)).status, 409, "a stale screen is refused");
    await step(lab.tokens.OWNER, { type: "analyze", facts: ["released without an invoice"], causes: [] });
    await step(lab.tokens.OWNER, { type: "recommend", recommendation: "invoice the released test" });
    assert.equal((await run(lab.tokens.OWNER, { type: "approve" })).body.code, "MAKER_CANNOT_CHECK");
    assert.equal((await run(lab.tokens.FINANCE, { type: "approve" })).status, 403);
    await step(lab.tokens.LAB_DIRECTOR, { type: "approve" });
    assert.equal((await run(lab.tokens.OWNER, { type: "assign", assigneeId: other.staff.OWNER.id })).body.code, "ASSIGNEE_UNKNOWN");
    await step(lab.tokens.OWNER, { type: "assign", assigneeId: lab.staff.FINANCE.id });
    const events = await call(t, "GET", `/fi/actions/${a.id}/events`, { token: lab.tokens.OWNER });
    assert.equal(events.body.events.length, 6);
    await step(lab.tokens.FINANCE, { type: "start" });
    assert.equal((await run(lab.tokens.FINANCE, { type: "complete", evidence: [{ sourceType: "order_item", sourceId: "typed-by-hand" }] })).body.code, "EVIDENCE_NOT_FOUND");
    await step(lab.tokens.FINANCE, { type: "complete", evidence: a.evidence });
    await assert.rejects(t.prisma.$executeRawUnsafe("update fi_action_event set actor_id='x' where action_id=$1", a.id), /append-only/);
    await t.app.get(FiService).runDaily();
    assert.equal((await call(t, "GET", "/fi/actions", { token: lab.tokens.OWNER })).body.items.length, 1);
  });
});
