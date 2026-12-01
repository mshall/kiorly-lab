import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/** E07 layered configuration on the shared configStore runner: global > organisation > lab, locks, registered keys only, organisation isolation, audited. */
describe("E07 layered configuration", () => {
  let t: TestApp; let a: Lab; let b: Lab; let lab2 = "";
  before(async () => { t = await bootApp(); a = await makeLab(t); b = await makeLab(t); lab2 = (await t.prisma.lab.create({ data: { orgId: a.orgId, name: "Config lab 2", code: "C2" } })).id; });
  after(async () => { await t.close(); });
  const set = (lab: Lab, body: object, role: "OWNER" | "RECEPTION" = "OWNER") => call(t, "PUT", "/config/entries", { token: lab.tokens[role], body });
  const resolve = (lab: Lab, key: string, labId?: string) => call(t, "GET", `/config/resolve?key=${key}${labId ? `&labId=${labId}` : ""}`, { token: lab.tokens.OWNER });

  it("global default, then organisation, then lab override: the most specific wins", async () => {
    const base = (await resolve(a, "orders.stat_tat_minutes")).body; assert.deepEqual([base.value, base.level], [60, "global"]);
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "org", value: 45 })).status, 200);
    const org = (await resolve(a, "orders.stat_tat_minutes", lab2)).body; assert.deepEqual([org.value, org.level], [45, "org"]);
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "branch", labId: lab2, value: 30 })).status, 200);
    const lab = (await resolve(a, "orders.stat_tat_minutes", lab2)).body; assert.deepEqual([lab.value, lab.level], [30, "branch"]);
    assert.equal((await resolve(a, "orders.stat_tat_minutes")).body.value, 45, "without a lab the organisation value applies");
  });

  it("registered keys only, typed and bounded; setting needs settings.manage", async () => {
    assert.equal((await set(a, { key: "made.up", level: "org", value: 1 })).status, 404);
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "org", value: 2 })).status, 400, "below the minimum");
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "org", value: "fast" })).status, 400, "wrong type");
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "branch", value: 20 })).status, 400, "a lab-level entry needs labId");
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "branch", labId: "nope", value: 20 })).status, 404);
    assert.equal((await set(a, { key: "orders.stat_tat_minutes", level: "org", value: 50 }, "RECEPTION")).status, 403);
    assert.ok((await call(t, "GET", "/config/keys", { token: a.tokens.RECEPTION })).body.length >= 4);
  });

  it("a locked key (medical validation) cannot be overridden by any organisation or lab", async () => {
    const r = await set(a, { key: "results.medical_validation_required", level: "org", value: false });
    assert.equal(r.status, 409); assert.equal(r.body.code, "LOCKED");
    assert.equal((await resolve(a, "results.medical_validation_required")).body.value, true);
  });

  it("organisations are independent; set and unset are audited; unset falls back", async () => {
    assert.equal((await resolve(b, "orders.stat_tat_minutes")).body.value, 60, "B never sees A's value");
    assert.equal((await call(t, "DELETE", `/config/entries?key=orders.stat_tat_minutes&level=branch&labId=${lab2}`, { token: a.tokens.OWNER })).body.removed, 1);
    assert.equal((await resolve(a, "orders.stat_tat_minutes", lab2)).body.value, 45);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: a.orgId, action: "config.set" } }));
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: a.orgId, action: "config.unset" } }));
    assert.equal(await t.prisma.configEntry.count({ where: { orgId: b.orgId } }), 0);
  });
});
