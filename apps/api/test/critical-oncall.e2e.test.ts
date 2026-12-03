import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, toProcessing } from "./helpers/app";

/** ADR-083 / L-P0-5: on-call contacts, failed-delivery handling, manual escalation, outage record. Independent of plan, payment and AI. */
describe("critical results fallback", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });
  const mkAlert = async (name: string, phone: string, labx: Lab = lab) => {
    const f = await makeOrder(t, labx, ["GLU"], { patient: { ...PATIENT, fullName: name, phone }, referringDoctorPhone: "+201000005555" });
    await toProcessing(t, labx, f);
    const item = (await call(t, "GET", `/orders/${f.orderId}`, { token: labx.tokens.TECHNOLOGIST })).body.items[0];
    const test = (await call(t, "GET", `/catalogue/tests/${item.testId}`, { token: labx.tokens.TECHNOLOGIST })).body;
    const r = await call(t, "POST", "/results", { token: labx.tokens.TECHNOLOGIST, body: { orderItemId: item.id, analyteId: test.analytes[0].analyteId, instrumentId: labx.instruments.bench, value: 650 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const a = await t.prisma.criticalAlert.findFirstOrThrow({ where: { orgId: labx.orgId, resultId: r.body.id } });
    return { alert: a, order: f };
  };
  const sent = (orgId: string, alertId: string) => t.prisma.notificationAttempt.findMany({ where: { orgId, relatedType: "CriticalAlert", relatedId: alertId }, orderBy: { createdAt: "asc" } });

  it("contacts: configure permission, masked phone for roles that only read, validation, deactivate", async () => {
    assert.equal((await call(t, "POST", "/critical/on-call", { token: T().RECEPTION, body: { name: "Dr On Call", roleLabel: "Pathologist", phone: "+201000004401", channels: ["SMS"], level: 1 } })).status, 403);
    assert.equal((await call(t, "POST", "/critical/on-call", { token: T().LAB_DIRECTOR, body: { name: "Nobody", roleLabel: "none", channels: ["SMS"], level: 1 } })).body.code, "CONTACT_NOT_REACHABLE");
    assert.equal((await call(t, "POST", "/critical/on-call", { token: T().LAB_DIRECTOR, body: { name: "Dr On Call", roleLabel: "Pathologist", phone: "+201000004401", channels: ["SMS"], level: 3 } })).status, 400);
    const c = await call(t, "POST", "/critical/on-call", { token: T().LAB_DIRECTOR, body: { name: "Dr Always", roleLabel: "Pathologist", phone: "+201000004401", channels: ["SMS", "WHATSAPP"], level: 0 } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const staff = (await call(t, "GET", "/critical/on-call", { token: T().TECHNOLOGIST })).body[0];
    assert.match(staff.phone, /\*\*\*/); assert.ok(!JSON.stringify(staff).includes("+201000004401"));
    assert.equal((await call(t, "GET", "/critical/on-call", { token: T().LAB_DIRECTOR })).body[0].phone, "+201000004401");
    assert.equal((await call(t, "PUT", `/critical/on-call/${c.body.id}/active`, { token: T().LAB_DIRECTOR, body: { active: false } })).body.active, false);
    await call(t, "PUT", `/critical/on-call/${c.body.id}/active`, { token: T().LAB_DIRECTOR, body: { active: true } });
  });

  it("a critical alert reaches on-call contacts of its level at once, others only on escalation; order number only, never a value; escalate-now moves one level", async () => {
    const lvl1 = await call(t, "POST", "/critical/on-call", { token: T().LAB_DIRECTOR, body: { name: "Dr Second", roleLabel: "Director on call", phone: "+201000004402", channels: ["SMS"], level: 1 } });
    // an inactive-hours contact (the current UTC hour is excluded) is never alerted
    const h = new Date().getUTCHours();
    await call(t, "POST", "/critical/on-call", { token: T().LAB_DIRECTOR, body: { name: "Dr Off Duty", roleLabel: "Pathologist", phone: "+201000004403", channels: ["SMS"], level: 0, startHour: (h + 2) % 24, endHour: (h + 3) % 24 } });
    const { alert } = await mkAlert("Crit One Synthetic", "+201000004410");
    let att = await sent(lab.orgId, alert.id);
    const refs = att.map((a) => a.recipientRef);
    assert.ok(refs.includes("+201000004401"), "level 0 contact alerted with the first alert");
    assert.ok(!refs.includes("+201000004402"), "level 1 contact not yet");
    assert.ok(!refs.includes("+201000004403"), "off duty");
    // 650 as a number of its own (not digits inside a random order number or id), a unit, or a value field (the old /650|mg|value/ failed when an id contained "650" or "mg")
    assert.ok(att.every((a) => !JSON.stringify(a.params).match(/(^|[^0-9A-Za-z])650([^0-9]|$)|mg\/|mmol|"value"/i)), "no value in any notification");
    const up = await call(t, "POST", `/critical-alerts/${alert.id}/escalate-now`, { token: T().LAB_DIRECTOR });
    assert.equal(up.status, 201, JSON.stringify(up.body)); assert.equal(up.body.escalationLevel, 1); assert.equal(up.body.status, "ESCALATED");
    att = await sent(lab.orgId, alert.id);
    assert.ok(att.some((a) => a.recipientRef === "+201000004402" && a.purpose === "CRITICAL_ESCALATION"), "level 1 contact alerted on escalation");
    assert.equal((await call(t, "POST", `/critical-alerts/${alert.id}/escalate-now`, { token: T().RECEPTION })).status, 403);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "critical.escalate_now", entityId: alert.id } }));
    void lvl1;
  });

  it("failed delivery: an issue is recorded once, the on-call contacts are alerted through their own channels, a manual escalation resolves it; the record is append-only", async () => {
    const bad = await call(t, "POST", "/critical/on-call", { token: T().LAB_DIRECTOR, body: { name: "Dr Voice", roleLabel: "Pathologist", phone: "+201000004499-fail", channels: ["VOICE"], level: 0 } });
    assert.equal(bad.status, 201);
    const { alert } = await mkAlert("Crit Two Synthetic", "+201000004411");
    const before = (await sent(lab.orgId, alert.id)).length;
    assert.ok((await sent(lab.orgId, alert.id)).some((a) => a.status === "FAILED"), "the VOICE attempt failed deterministically");
    await t.critical.sweep(new Date(), { orgId: lab.orgId });
    const open = (await call(t, "GET", "/critical/delivery-issues", { token: T().TECHNOLOGIST })).body.filter((i: any) => i.alertId === alert.id);
    assert.equal(open.length, 1); assert.equal(open[0].channel, "VOICE"); assert.match(open[0].recipientMasked, /\*\*\*/);
    assert.ok((await sent(lab.orgId, alert.id)).length > before, "other contacts were alerted because of the failure");
    await t.critical.sweep(new Date(), { orgId: lab.orgId });
    assert.equal((await call(t, "GET", "/critical/delivery-issues", { token: T().TECHNOLOGIST })).body.filter((i: any) => i.alertId === alert.id).length, 1, "idempotent per attempt");
    const m = await call(t, "POST", `/critical-alerts/${alert.id}/manual-escalation`, { token: T().TECHNOLOGIST, body: { method: "PHONE_CALL", outcome: "REACHED", note: "reached by phone, will come in" } });
    assert.equal(m.status, 201, JSON.stringify(m.body));
    assert.equal((await call(t, "GET", "/critical/delivery-issues", { token: T().TECHNOLOGIST })).body.filter((i: any) => i.alertId === alert.id).length, 0, "resolved by the manual escalation");
    assert.equal((await call(t, "GET", `/critical-alerts/${alert.id}/manual-escalation`, { token: T().TECHNOLOGIST })).body.length, 1);
    await assert.rejects(t.prisma.criticalManualEscalation.update({ where: { id: m.body.id }, data: { outcome: "NOT_REACHED" } }), /append|forbid|immutable|not allowed/i);
    // the alert itself still needs a read-back acknowledgement
    assert.equal((await t.prisma.criticalAlert.findUniqueOrThrow({ where: { id: alert.id } })).status, "OPEN");
    assert.equal((await call(t, "POST", `/critical-alerts/${alert.id}/ack`, { token: T().AUTHORIZED_SIGNATORY, body: { note: "read back" } })).status, 201);
  });

  it("outage record: declared with a procedure; cannot be closed while a critical alert raised during it has no manual escalation; nothing passes in silence", async () => {
    assert.equal((await call(t, "POST", "/critical/outages", { token: T().TECHNOLOGIST, body: { kind: "MESSAGING_PROVIDER", procedure: "short" } })).status, 400);
    const o = await call(t, "POST", "/critical/outages", { token: T().TECHNOLOGIST, body: { kind: "MESSAGING_PROVIDER", procedure: "Phone the on-call pathologist from the desk phone and log each call here" } });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    assert.equal((await call(t, "POST", "/critical/outages", { token: T().TECHNOLOGIST, body: { kind: "INTERNET", procedure: "a second one while open, long enough" } })).body.code, "OUTAGE_ALREADY_OPEN");
    const cur = await call(t, "GET", "/critical/outages/current", { token: T().TECHNOLOGIST }); assert.equal(cur.body.outage?.id, o.body.id, JSON.stringify(cur.body));
    const { alert } = await mkAlert("Crit Three Synthetic", "+201000004412");
    const close = await call(t, "POST", `/critical/outages/${o.body.id}/close`, { token: T().TECHNOLOGIST, body: { summary: "provider restored after 40 minutes" } });
    assert.equal(close.status, 409); assert.equal(close.body.code, "ALERTS_WITHOUT_MANUAL_ESCALATION"); assert.ok(close.body.alertIds.includes(alert.id));
    await call(t, "POST", `/critical-alerts/${alert.id}/manual-escalation`, { token: T().TECHNOLOGIST, body: { method: "PHONE_CALL", outcome: "LEFT_MESSAGE" } });
    const ok = await call(t, "POST", `/critical/outages/${o.body.id}/close`, { token: T().TECHNOLOGIST, body: { summary: "provider restored after 40 minutes" } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await call(t, "GET", "/critical/outages/current", { token: T().TECHNOLOGIST })).body.outage, null);
    assert.equal((await call(t, "POST", `/critical/outages/${o.body.id}/close`, { token: T().TECHNOLOGIST, body: { summary: "closing again, nothing new" } })).body.code, "OUTAGE_ALREADY_CLOSED");
  });

  it("never gated by plan, payment or AI: a LITE lab with an expired-looking subscription state still raises, notifies, escalates and records", async () => {
    const lite = await makeLab(t, { edition: "LITE" });
    assert.equal((await call(t, "POST", "/critical/on-call", { token: lite.tokens.OWNER, body: { name: "Lite On Call", roleLabel: "Owner", phone: "+201000004420", channels: ["SMS"], level: 0 } })).status, 201);
    const { alert } = await mkAlert("Crit Lite Synthetic", "+201000004421", lite);
    assert.ok((await sent(lite.orgId, alert.id)).some((a) => a.recipientRef === "+201000004420"));
    assert.equal((await call(t, "POST", `/critical-alerts/${alert.id}/escalate-now`, { token: lite.tokens.LAB_DIRECTOR })).status, 201);
    assert.equal((await call(t, "POST", `/critical-alerts/${alert.id}/manual-escalation`, { token: lite.tokens.TECHNOLOGIST, body: { method: "IN_PERSON", outcome: "REACHED" } })).status, 201);
    // no money, plan or AI symbol in the fallback code
    const { readFileSync } = await import("node:fs"); const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "src", "modules", "critical", "on-call.service.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.ok(!/entitlement|subscription|invoice|payment|feature-flags|assertFlagOn|RequiresFlag|copilot|\bai\b/i.test(src), "fallback code reads no plan, payment, flag or AI state");
  });
});
