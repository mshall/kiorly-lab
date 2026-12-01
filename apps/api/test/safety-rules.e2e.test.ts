import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";

/** E22: rule approval and versioning for the critical-value and delta-check rules. Flag LAB_SAFETY_RULE_APPROVAL, OFF by default. */
describe("E22 safety rules: maker-checker approval and versioning", () => {
  let t: TestApp, lab: Lab, other: Lab;
  const on = () => { process.env.LAB_SAFETY_RULE_APPROVAL = "on"; };
  const off = () => { delete process.env.LAB_SAFETY_RULE_APPROVAL; };
  const T = () => lab.tokens;
  const propose = (analyteId: string, payload: Record<string, unknown>, token = T().SUPERVISOR, kind = "CRITICAL_VALUE") => call(t, "POST", "/safety-rules", { token, body: { kind, analyteId, payload, reason: "clinical governance review" } });
  const criticalNow = async (code: string) => { const r = await call(t, "GET", "/critical-rules", { token: T().OWNER }); return r.body.find((x: any) => x.analyte.code === code); };
  const flagOf = async (value: number) => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { fullName: `Rule ${Math.random()}`, dateOfBirth: "1985-01-01", sex: "F", phone: `+2010${Math.floor(Math.random() * 1e7)}` } });
    await toProcessing(t, lab, f);
    await enterAndTechValidate(t, lab, f.orderId, { GLU: value });
    return (await call(t, "GET", `/orders/${f.orderId}/results`, { token: T().TECHNOLOGIST })).body[0].flag as string;
  };

  before(async () => { off(); t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); await qcPass(t, lab, lab.instruments.bench, ["GLU"]); });
  after(async () => { off(); await t.close(); });

  it("OFF by default: the approval routes refuse, the legacy setters behave exactly as before, status says disabled", async () => {
    off();
    assert.equal((await call(t, "GET", "/safety-rules/status", { token: T().OWNER })).body.enabled, false);
    const r = await propose(lab.analytes.GLU, { criticalHigh: 400, ackWithinMinutes: 30 });
    assert.equal(r.status, 409); assert.equal(r.body.code, "SAFETY_RULE_APPROVAL_DISABLED");
    const direct = await call(t, "PUT", `/analytes/${lab.analytes.GLU}/critical-rule`, { token: T().SUPERVISOR, body: { criticalLow: 40, criticalHigh: 480, ackWithinMinutes: 25 } });
    assert.equal(direct.status, 200, JSON.stringify(direct.body));
    assert.equal((await criticalNow("GLU")).criticalHigh, "480");
    assert.equal((await call(t, "PUT", `/analytes/${lab.analytes.GLU}/auto-verification`, { token: T().TECHNOLOGIST, body: { enabled: true, maxDeltaPercent: 40 } })).status, 200);
    assert.equal(await t.prisma.safetyRuleVersion.count({ where: { orgId: lab.orgId } }), 0, "nothing versioned while off");
  });

  it("ON: direct changes to critical and delta limits are refused, unchanged values and other fields still pass; permissions and roles", async () => {
    on();
    const cur = await criticalNow("GLU");
    const same = await call(t, "PUT", `/analytes/${lab.analytes.GLU}/critical-rule`, { token: T().SUPERVISOR, body: { criticalLow: Number(cur.criticalLow), criticalHigh: Number(cur.criticalHigh), ackWithinMinutes: cur.ackWithinMinutes } });
    assert.equal(same.status, 200, "an unchanged rule is not a change");
    const changed = await call(t, "PUT", `/analytes/${lab.analytes.GLU}/critical-rule`, { token: T().SUPERVISOR, body: { criticalLow: 40, criticalHigh: 300, ackWithinMinutes: 25 } });
    assert.equal(changed.status, 409); assert.equal(changed.body.code, "RULE_APPROVAL_REQUIRED");
    assert.equal((await criticalNow("GLU")).criticalHigh, cur.criticalHigh, "the rule in force did not move");
    assert.equal((await call(t, "PUT", `/analytes/${lab.analytes.GLU}/auto-verification`, { token: T().TECHNOLOGIST, body: { enabled: true, maxDeltaPercent: 10 } })).body.code, "RULE_APPROVAL_REQUIRED");
    assert.equal((await call(t, "PUT", `/analytes/${lab.analytes.GLU}/auto-verification`, { token: T().TECHNOLOGIST, body: { enabled: false, maxDeltaPercent: 40 } })).status, 200, "toggling auto-verification with the same delta is not a limit change");
    assert.equal((await propose(lab.analytes.GLU, { criticalHigh: 300, ackWithinMinutes: 25 }, T().RECEPTION)).status, 403);
    assert.equal((await call(t, "GET", "/safety-rules", { token: T().PHLEBOTOMIST })).status, 403);
    assert.equal((await call(t, "GET", "/safety-rules", { token: T().AUTHORIZED_SIGNATORY })).status, 200);
  });

  it("baseline: rules already in force get an approved version 1 without changing a value; only a clinical user can run it; idempotent", async () => {
    on();
    const s0 = (await call(t, "GET", "/safety-rules/status", { token: T().OWNER })).body;
    assert.ok(s0.rulesWithoutApprovedVersion > 0);
    assert.equal((await call(t, "POST", "/safety-rules/baseline", { token: T().OWNER })).body.code, "APPROVER_NOT_CLINICAL", "the owner is not a clinical approver");
    const before = JSON.stringify((await criticalNow("GLU")));
    const b = await call(t, "POST", "/safety-rules/baseline", { token: T().LAB_DIRECTOR });
    assert.equal(b.status, 201, JSON.stringify(b.body)); assert.ok(b.body.created > 0);
    assert.equal(JSON.stringify(await criticalNow("GLU")), before, "values untouched, nothing stops firing");
    assert.equal((await call(t, "POST", "/safety-rules/baseline", { token: T().LAB_DIRECTOR })).body.created, 0);
    const v1 = (await call(t, "GET", `/safety-rules?analyteId=${lab.analytes.GLU}&kind=CRITICAL_VALUE`, { token: T().OWNER })).body;
    assert.deepEqual([v1.length, v1[0].version, v1[0].state, v1[0].baseline, v1[0].authorId], [1, 1, "APPROVED", true, "legacy-import"]);
    assert.equal((await call(t, "GET", "/safety-rules/status", { token: T().OWNER })).body.rulesWithoutApprovedVersion, 0);
  });

  it("a draft never fires; approval by a different clinical user makes it fire; the previous version is retired", async () => {
    on();
    assert.notEqual(await flagOf(360), "CRITICAL_HIGH", "before: 360 is not critical (limit 480)");
    const d = await propose(lab.analytes.GLU, { criticalLow: 40, criticalHigh: 300, ackWithinMinutes: 20 });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    assert.deepEqual([d.body.version, d.body.state, d.body.authorId], [2, "DRAFT", lab.staff.SUPERVISOR.id]);
    assert.equal((await criticalNow("GLU")).criticalHigh, "480", "a draft changes nothing in force");
    assert.notEqual(await flagOf(360), "CRITICAL_HIGH", "the draft does not fire");
    assert.equal((await propose(lab.analytes.GLU, { criticalHigh: 250, ackWithinMinutes: 20 })).body.code, "DRAFT_ALREADY_OPEN");
    // maker-checker
    assert.equal((await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().RECEPTION, body: {} })).status, 403, "no permission");
    assert.equal((await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().OWNER, body: {} })).body.code, "APPROVER_NOT_CLINICAL");
    await t.prisma.staffUser.update({ where: { id: lab.staff.AUTHORIZED_SIGNATORY.id }, data: { signatoryLicenceExpiresAt: new Date(Date.now() - 86_400_000) } });
    assert.equal((await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().AUTHORIZED_SIGNATORY, body: {} })).body.code, "APPROVER_LICENCE_EXPIRED");
    await t.prisma.staffUser.update({ where: { id: lab.staff.AUTHORIZED_SIGNATORY.id }, data: { signatoryLicenceExpiresAt: null } });
    const ok = await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().AUTHORIZED_SIGNATORY, body: { note: "reviewed against the lab SOP" } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.deepEqual([ok.body.state, ok.body.approverId, ok.body.approverRole], ["APPROVED", lab.staff.AUTHORIZED_SIGNATORY.id, "AUTHORIZED_SIGNATORY"]);
    const now = await criticalNow("GLU");
    assert.deepEqual([now.criticalHigh, now.ackWithinMinutes], ["300", 20]);
    assert.equal(await flagOf(360), "CRITICAL_HIGH", "after approval the new limit fires");
    const versions = (await call(t, "GET", `/safety-rules?analyteId=${lab.analytes.GLU}&kind=CRITICAL_VALUE`, { token: T().OWNER })).body;
    assert.deepEqual(versions.map((v: any) => [v.version, v.state]), [[2, "APPROVED"], [1, "RETIRED"]]);
    assert.equal((await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().LAB_DIRECTOR, body: {} })).body.code, "RULE_NOT_DRAFT", "a version is approved once");
    assert.equal((await propose(lab.analytes.GLU, { criticalLow: 40, criticalHigh: 300, ackWithinMinutes: 20 })).body.code, "NO_CHANGE");
  });

  it("the author cannot approve their own version; reject and withdraw end a draft without touching the rule in force", async () => {
    on();
    const d = await propose(lab.analytes.GLU, { criticalLow: 40, criticalHigh: 350, ackWithinMinutes: 20 }, T().LAB_DIRECTOR);
    assert.equal(d.status, 201);
    assert.equal((await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().LAB_DIRECTOR, body: {} })).body.code, "AUTHOR_CANNOT_APPROVE");
    const rej = await call(t, "POST", `/safety-rules/${d.body.id}/reject`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "limit not supported by the SOP" } });
    assert.deepEqual([rej.status, rej.body.state, rej.body.decisionNote], [201, "REJECTED", "limit not supported by the SOP"]);
    assert.equal((await criticalNow("GLU")).criticalHigh, "300");
    const d2 = await propose(lab.analytes.GLU, { criticalLow: 40, criticalHigh: 320, ackWithinMinutes: 20 });
    assert.equal(d2.body.version, 4, "versions keep counting up");
    assert.equal((await call(t, "POST", `/safety-rules/${d2.body.id}/withdraw`, { token: T().LAB_DIRECTOR })).body.code, "ONLY_AUTHOR_CAN_WITHDRAW");
    assert.equal((await call(t, "POST", `/safety-rules/${d2.body.id}/withdraw`, { token: T().SUPERVISOR })).body.state, "WITHDRAWN");
    assert.equal((await criticalNow("GLU")).criticalHigh, "300");
  });

  it("delta-check limits follow the same path and keep the auto-verification switch as it was", async () => {
    on();
    const avrBefore = await t.prisma.autoVerificationRule.findUniqueOrThrow({ where: { orgId_analyteId: { orgId: lab.orgId, analyteId: lab.analytes.GLU } } });
    const d = await propose(lab.analytes.GLU, { maxDeltaPercent: 25, deltaWindowDays: 14 }, T().SUPERVISOR, "DELTA_CHECK");
    assert.equal(d.status, 201, JSON.stringify(d.body));
    assert.equal(Number((await t.prisma.autoVerificationRule.findUniqueOrThrow({ where: { orgId_analyteId: { orgId: lab.orgId, analyteId: lab.analytes.GLU } } })).maxDeltaPercent), Number(avrBefore.maxDeltaPercent), "draft does not apply");
    assert.equal((await call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: T().AUTHORIZED_SIGNATORY, body: {} })).status, 201);
    const avr = await t.prisma.autoVerificationRule.findUniqueOrThrow({ where: { orgId_analyteId: { orgId: lab.orgId, analyteId: lab.analytes.GLU } } });
    assert.deepEqual([Number(avr.maxDeltaPercent), avr.deltaWindowDays, avr.enabled], [25, 14, avrBefore.enabled]);
    assert.equal((await propose(lab.analytes.GLU, { maxDeltaPercent: -3 }, T().SUPERVISOR, "DELTA_CHECK")).body.code, "RULE_PAYLOAD_INVALID");
    assert.equal((await propose(lab.analytes.GLU, { criticalHigh: 5 }, T().SUPERVISOR, "CRITICAL_VALUE")).body.code, "RULE_PAYLOAD_INVALID");
  });

  it("parallel approvals of one draft produce exactly one approved version; other organisations cannot see or approve it", async () => {
    on();
    const d = await propose(lab.analytes.GLU, { criticalLow: 45, criticalHigh: 310, ackWithinMinutes: 20 });
    const rs = await Promise.all([T().AUTHORIZED_SIGNATORY, T().LAB_DIRECTOR, T().AUTHORIZED_SIGNATORY, T().LAB_DIRECTOR].map((tok) => call(t, "POST", `/safety-rules/${d.body.id}/approve`, { token: tok, body: {} })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.body.code ?? r.status)));
    assert.equal(await t.prisma.safetyRuleVersion.count({ where: { orgId: lab.orgId, kind: "CRITICAL_VALUE", analyteId: lab.analytes.GLU, state: "APPROVED" } }), 1);
    const d2 = await propose(lab.analytes.GLU, { criticalLow: 45, criticalHigh: 330, ackWithinMinutes: 20 });
    assert.equal((await call(t, "POST", `/safety-rules/${d2.body.id}/approve`, { token: other.tokens.AUTHORIZED_SIGNATORY, body: {} })).status, 404);
    assert.equal((await call(t, "GET", "/safety-rules", { token: other.tokens.OWNER })).body.length, 0);
    assert.equal((await propose(lab.analytes.GLU, { criticalHigh: 300, ackWithinMinutes: 20 }, other.tokens.SUPERVISOR)).status, 404, "another organisation's analyte");
    await call(t, "POST", `/safety-rules/${d2.body.id}/withdraw`, { token: T().SUPERVISOR });
  });

  it("every step is audited with the rule, version and people involved", async () => {
    const actions = (await t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, action: { startsWith: "safety_rule." } } })).map((a) => a.action);
    for (const a of ["safety_rule.drafted", "safety_rule.approved", "safety_rule.rejected", "safety_rule.withdrawn", "safety_rule.baselined"]) assert.ok(actions.includes(a), a);
    const appr = await t.prisma.auditLog.findFirstOrThrow({ where: { orgId: lab.orgId, action: "safety_rule.approved" } });
    assert.ok((appr.meta as any).authorId && appr.actorId && (appr.meta as any).authorId !== appr.actorId);
  });
});
