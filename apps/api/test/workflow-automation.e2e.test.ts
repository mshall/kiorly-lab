// V5.1 workflow runtime in the lab: reagent reorder REQUEST behind lab.reagent_reorder_drafts (OFF). Synthetic data, no patient identifiers.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

const FLAG = "lab.reagent_reorder_drafts";
const flag = (t: TestApp, on: boolean) => t.flags.setSnapshot({ product: "kiorly-lab", version: Date.now(), generatedAt: new Date().toISOString(), flags: [{ key: "lab.module" }, { key: FLAG, launchLocked: true, gateSatisfied: on }] } as never);

describe("V5.1 workflow automation in the lab (flag lab.reagent_reorder_drafts)", () => {
  let t: TestApp; let lab: Lab; let other: Lab; let itemId: string;
  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: lab.orgId }, data: { centralProcurementEnabled: true } });
    itemId = (await t.prisma.inventoryItem.create({ data: { orgId: lab.orgId, code: "REAG-WF", name: "Glucose reagent" } })).id;
  });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });
  const body = (eventId: string, extra: object = {}) => ({ eventId, labId: lab.labId, itemId, qty: 20, ...extra });

  it("OFF: reads work and say so; every write is 403 FEATURE_DISABLED; nothing is created", async () => {
    flag(t, false);
    const st = await call(t, "GET", "/automation/status", { token: lab.tokens.OWNER }); assert.equal(st.status, 200);
    assert.deepEqual({ e: st.body.enabled, tax: st.body.taxBoundary, v: st.body.valueResults }, { e: false, tax: "PROHIBITED_BY_FOUNDER_POLICY", v: "NOT_MEASURED" });
    const w = await call(t, "POST", "/automation/executions", { token: lab.tokens.SUPERVISOR, body: body("off-1") });
    assert.deepEqual({ s: w.status, c: w.body.code, k: w.body.key }, { s: 403, c: "FEATURE_DISABLED", k: FLAG });
    assert.equal(await t.prisma.workflowExecution.count({ where: { tenantId: lab.orgId } }), 0);
  });

  it("ON: waits for a different approver, then creates exactly one reorder request, durably and per organisation", async () => {
    flag(t, true);
    const s = await call(t, "POST", "/automation/executions", { token: lab.tokens.SUPERVISOR, body: body("ev-1") }); assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual({ ok: s.body.ok, st: s.body.status }, { ok: true, st: "WAITING_APPROVAL" }); const id = s.body.id as string;
    assert.equal(await t.prisma.procurementRequest.count({ where: { orgId: lab.orgId } }), 0, "nothing before approval");
    const dup = await call(t, "POST", "/automation/executions", { token: lab.tokens.SUPERVISOR, body: body("ev-1") }); assert.equal(dup.body.code, "DUPLICATE_TRIGGER");
    const foreign = await call(t, "POST", `/automation/executions/${id}/approve`, { token: other.tokens.OWNER }); assert.notEqual(foreign.body.ok, true, "another organisation cannot approve");
    const ok = await call(t, "POST", `/automation/executions/${id}/approve`, { token: lab.tokens.OWNER }); assert.deepEqual({ ok: ok.body.ok, st: ok.body.status }, { ok: true, st: "COMPLETED" }, JSON.stringify(ok.body));
    const reqs = await t.prisma.procurementRequest.findMany({ where: { orgId: lab.orgId }, include: { lines: true } });
    assert.equal(reqs.length, 1); assert.equal(reqs[0]!.lines.length, 1);
    const row = await t.prisma.workflowExecution.findUnique({ where: { id } }); assert.equal(row?.status, "COMPLETED"); assert.ok(row!.version > 1);
    assert.ok((await t.prisma.workflowAuditEvent.count({ where: { execId: id } })) >= 4);
    assert.equal((await call(t, "GET", "/automation/executions", { token: lab.tokens.OWNER })).body.length, 1);
    assert.equal((await call(t, "GET", "/automation/executions", { token: other.tokens.OWNER })).body.length, 0, "tenant isolation");
  });

  it("cancelling a waiting run and a dry run create no request", async () => {
    flag(t, true);
    const before = await t.prisma.procurementRequest.count({ where: { orgId: lab.orgId } });
    const s = await call(t, "POST", "/automation/executions", { token: lab.tokens.SUPERVISOR, body: body("ev-2") });
    assert.equal((await call(t, "POST", `/automation/executions/${s.body.id}/cancel`, { token: lab.tokens.SUPERVISOR })).body.ok, true);
    await call(t, "POST", "/automation/executions", { token: lab.tokens.SUPERVISOR, body: body("ev-3", { dryRun: true }) });
    assert.equal(await t.prisma.procurementRequest.count({ where: { orgId: lab.orgId } }), before);
  });
});
