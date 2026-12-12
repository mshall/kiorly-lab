// Laboratory Control Tower (V5): read-only snapshot, tenant scoping, and the two V5.1 engine wirings (reorder drafts, quality findings) that are OFF by default. Synthetic data.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

const flags = (t: TestApp, keys: string[]) => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.module" }, ...keys.map((key) => ({ key, launchLocked: true, gateSatisfied: true }))] } as never);

describe("laboratory control tower", () => {
  let t: TestApp; let lab: Lab; let other: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); await makeOrder(t, lab, ["CBC"]); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });

  it("shows the organisation's own work, never a figure from another organisation, and reads without writing", async () => {
    const mine = await call(t, "GET", "/control-tower", { token: lab.tokens.OWNER });
    assert.equal(mine.status, 200);
    assert.ok(Object.values(mine.body.orderItems as Record<string, number>).reduce((a, b) => a + b, 0) >= 1);
    const theirs = await call(t, "GET", "/control-tower", { token: other.tokens.OWNER });
    assert.equal(theirs.status, 200);
    assert.equal(Object.values(theirs.body.orderItems as Record<string, number>).reduce((a, b) => a + b, 0), 0);
    assert.equal(mine.body.turnaround.method.includes("not a delay prediction"), true);
  });

  it("answers 404 for a branch of another organisation, and never echoes it", async () => {
    const r = await call(t, "GET", `/control-tower?labId=${other.labId}`, { token: lab.tokens.OWNER });
    assert.equal(r.status, 404); assert.ok(!JSON.stringify(r.body).includes(other.labId));
  });

  it("reorder drafts are OFF by default (403 FEATURE_DISABLED) and, when on, create no purchase order", async () => {
    t.flags.setSnapshot(null);
    const off = await call(t, "GET", "/control-tower/reorder-drafts", { token: lab.tokens.OWNER });
    assert.deepEqual([off.status, off.body.code], [403, "FEATURE_DISABLED"]);
    flags(t, ["lab.reagent_reorder_drafts"]);
    const before = await t.prisma.purchaseOrder.count({ where: { orgId: lab.orgId } });
    const on = await call(t, "GET", "/control-tower/reorder-drafts", { token: lab.tokens.OWNER });
    assert.equal(on.status, 200); assert.ok(on.body.drafts.every((d: any) => d.draftOnly === true));
    assert.equal(await t.prisma.purchaseOrder.count({ where: { orgId: lab.orgId } }), before);
    assert.equal((await call(t, "GET", `/control-tower/reorder-drafts?labId=${other.labId}`, { token: lab.tokens.OWNER })).status, 404);
  });

  it("quality findings are absent while their flag is off, and present and never a proof of compliance when on", async () => {
    t.flags.setSnapshot(null);
    assert.equal((await call(t, "GET", "/control-tower", { token: lab.tokens.OWNER })).body.qualityFindings.enabled, false);
    flags(t, ["lab.quality_findings"]);
    const q = (await call(t, "GET", "/control-tower", { token: lab.tokens.OWNER })).body.qualityFindings;
    assert.equal(q.enabled, true); assert.equal(q.proofOfCompliance, false);
  });
});
