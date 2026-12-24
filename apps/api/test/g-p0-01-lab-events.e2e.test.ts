import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateEvent } from "@kiorly/contracts";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, qcPass, toProcessing } from "./helpers/app";
import { post } from "./helpers/hmac";
import { resetBreakers } from "../src/common/outbound-breaker";
import { type Received, consumer } from "./helpers/event-sinks";

/**
 * G-P0-01 (producer side): LabResultReleased, LabReportCorrected, LabReportRevoked, LabStructuredResultsShared and LabCriticalEscalated leave the Lab through the
 * transactional outbox, signed, to Kiorly and (opt-in, LAB_CLINIC_EVENTS=on) to the ordering Kiorly Clinic. Opaque ids only; the content is fetched through the
 * scoped integration API. Delivery is idempotent (one logical event id per event, consumer dedupe), ordered per laboratory order, dead-lettered after the attempt
 * budget and replayed only by an authorised person of the same organisation, audited. Real database, real HTTP consumer fixtures, synthetic data only.
 */

describe("G-P0-01 Lab report events: outbox, signed delivery to Kiorly and the ordering Clinic, ordering, DLQ, scoped replay, consent", () => {
  let t: TestApp;
  let lab: Lab;
  let other: Lab;
  let clinic: { id: string; key: string; secret: string };
  let clinicB: { id: string; key: string; secret: string };
  let kx: { id: string; key: string; secret: string; webhookSecret: string };
  const CLINIC_CALLBACK_SECRET = "synthetic-clinic-issued-secret-0001";
  const clinicSink = consumer("clinic", () => CLINIC_CALLBACK_SECRET);
  const kiorlySink = consumer("kiorly", () => kx.webhookSecret);
  const saved: Record<string, string | undefined> = {};
  const T = () => lab.tokens;

  before(async () => {
    for (const k of ["KIORLY_MODE", "LAB_CLINIC_EVENTS"]) saved[k] = process.env[k];
    process.env.KIORLY_MODE = "real"; // real HTTP to the local fixtures below only
    process.env.LAB_CLINIC_EVENTS = "on";
    t = await bootApp();
    lab = await makeLab(t);
    other = await makeLab(t);
    const clinicUrl = await clinicSink.listen();
    const marketplaceUrl = await kiorlySink.listen();
    kx = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_BOOKING", kiorlyBaseUrl: marketplaceUrl } })).body;
    clinic = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    clinicB = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    const cb = await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().OWNER, body: { callbackUrl: `${clinicUrl}/marketplace/v1/lab-order-documents/events`, callbackKey: "kc_synthetic_lab_client", callbackSecret: CLINIC_CALLBACK_SECRET } });
    assert.equal(cb.status, 200, JSON.stringify(cb.body));
    assert.ok(!JSON.stringify(cb.body).includes(CLINIC_CALLBACK_SECRET), "the callback secret is never returned");
    assert.equal((await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().RECEPTION, body: { callbackUrl: `${clinicUrl}/x`, callbackKey: "k", callbackSecret: "s".repeat(24) } })).status, 403);
    assert.equal((await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: other.tokens.OWNER, body: { callbackUrl: `${clinicUrl}/x`, callbackKey: "k", callbackSecret: "s".repeat(24) } })).status, 404, "another organisation cannot touch this client");
    assert.equal((await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().OWNER, body: { callbackUrl: "http://example.com/x", callbackKey: "k", callbackSecret: "s".repeat(24) } })).status, 400, "plain http only to a local host");
    // the Clinic's marketplace routes have no /api/v1 prefix: that path 404s and, as delivery is ordered per order, would hold every later event of the order
    const wrong = await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().OWNER, body: { callbackUrl: `${clinicUrl}/api/v1/marketplace/v1/lab-order-documents/events`, callbackKey: "k", callbackSecret: "s".repeat(24) } });
    assert.deepEqual([wrong.status, wrong.body.code], [400, "CALLBACK_PATH_INVALID"]);
    assert.equal((await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().OWNER, body: { callbackUrl: `${clinicUrl}/somewhere/else`, callbackKey: "k", callbackSecret: "s".repeat(24) } })).body.code, "CALLBACK_PATH_INVALID");
    await qcPass(t, lab, lab.instruments.bench, Object.keys(NORMAL));
  });
  after(async () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    clinicSink.server.close(); kiorlySink.server.close();
    await t.close();
  });
  beforeEach(() => { clinicSink.reset(); kiorlySink.reset(); });

  const drain = async (rounds = 6) => { for (let i = 0; i < rounds; i++) { resetBreakers(); /* sweeps run back to back on a simulated clock: no real cool-down passes */ await t.outbox.dispatchDue(new Date(Date.now() + 3_600_000 * (i + 1))); } };
  const clinicOrder = async (ref: string, consentChannels = ["KIORLY_CLINIC_IMPORT", "PRINTED"], c = clinic) => {
    const r = await post(t, c, "/integration/v1/orders", { sourceRef: ref, patient: { fullName: "Synthetic Patient G01", phone: "+201000004401", sex: "F", dateOfBirth: "1980-01-01", externalId: `pat_${ref}` }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels, referringDoctor: { name: "Dr Synthetic", ref: "doc_g01", phone: "+201000004402" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = (await call(t, "GET", `/orders/${r.body.orderId}`, { token: T().RECEPTION })).body;
    return { orderId: r.body.orderId as string, order: o, specimens: o.specimens.map((s: any) => ({ id: s.id, barcode: s.barcode })) };
  };
  const validateAndSign = async (orderId: string) => {
    await call(t, "POST", `/orders/${orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    const s = await call(t, "POST", `/orders/${orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    return s.body.id as string;
  };
  const release = async (reportId: string, channels = ["KIORLY_CLINIC_IMPORT"]) => {
    const r = await call(t, "POST", `/reports/${reportId}/release`, { token: T().RECEPTION, body: { channels } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  };
  const correct = async (orderId: string, value: number) => {
    const res = (await call(t, "GET", `/orders/${orderId}/results`, { token: T().TECHNOLOGIST })).body.find((x: any) => x.status === "RELEASED");
    const c = await call(t, "POST", `/results/${res.id}/correct`, { token: T().TECHNOLOGIST, body: { value, reason: "transcription error in entry" } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    await call(t, "POST", `/results/${c.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value } });
    await call(t, "POST", `/results/${c.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
    await call(t, "POST", `/results/${c.body.id}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    const v2 = await call(t, "POST", `/orders/${orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(v2.status, 201, JSON.stringify(v2.body));
    return v2.body.id as string;
  };
  const releasedOrder = async (ref: string, consent?: string[]) => {
    const f = await clinicOrder(ref, consent);
    await toProcessing(t, lab, f);
    await enterAndTechValidate(t, lab, f.orderId, NORMAL);
    const v1 = await validateAndSign(f.orderId);
    await release(v1);
    return { ...f, v1 };
  };

  it("release then correction after release: the ordering Clinic and Kiorly each apply release v1, release v2 and the correction exactly once, in version order, signed, without PHI", async () => {
    const f = await releasedOrder("g01_corr_1");
    const v2 = await correct(f.orderId, 140);
    await release(v2);
    // at-least-once with duplicates: the Clinic receiver is down for the first two attempts, the dispatcher runs repeatedly, and the same rows are offered again
    clinicSink.failNext(2);
    await drain(8);
    const ofType = (s: Received[], type: string) => s.filter((e) => e.type === type && e.data.orderId === f.orderId);
    for (const [name, sink] of [["clinic", clinicSink], ["kiorly", kiorlySink]] as const) {
      const rel = ofType(sink.applied, "LabResultReleased");
      assert.deepEqual(rel.map((e) => e.data.reportVersion), [1, 2], `${name}: one release per version, v1 first`);
      const corr = ofType(sink.applied, "LabReportCorrected");
      assert.equal(corr.length, 1, `${name}: the correction arrives exactly once`);
      assert.deepEqual([corr[0]!.data.reportId, corr[0]!.data.reportVersion], [v2, 2]);
      const st = sink.state.get(f.orderId)!;
      assert.deepEqual([st.reportId, st.version, st.superseded], [v2, 2, [f.v1]], `${name}: v2 current, v1 marked superseded`);
      for (const e of sink.applied) {
        assert.equal(validateEvent(e.type, e.envelope).valid, true, `${name}: ${e.type} matches the contract ${JSON.stringify(validateEvent(e.type, e.envelope))}`);
        const s = JSON.stringify(e.data);
        assert.ok(!/Synthetic Patient|\+2010000044|1980-01-01/.test(s), `${name}: no identity data in ${e.type}`);
        // values travel only in LabStructuredResultsShared (G-XP-05: to the ordering clinic under its import consent)
        if (e.type !== "LabStructuredResultsShared") assert.ok(!/"value"|"values"|"results"/.test(s), `${name}: no values in ${e.type}`);
      }
    }
    assert.ok(clinicSink.applied.every((e) => e.target === "KIORLY_CLINIC"));
    // the Clinic places events by its own order id first (labOrderId, Clinic 49f89028): every direct copy carries it, so a correction needs no prior status event
    for (const e of clinicSink.applied.filter((x) => x.data.orderId === f.orderId)) assert.equal(e.data.labOrderId, "g01_corr_1", `${e.type} carries the Clinic's order id`);
    assert.ok(kiorlySink.applied.filter((x) => x.data.orderId === f.orderId && x.type !== "LabOrderStatusChanged").every((x) => x.data.labOrderId === undefined), "the Kiorly copy is unchanged (the relay adds it)");
    assert.ok(kiorlySink.applied.every((e) => e.target === "KIORLY"));
    // the same logical event id reaches both consumers
    const CLINIC_TYPES = ["LabOrderStatusChanged", "LabResultReleased", "LabReportCorrected", "LabReportRevoked", "LabCriticalEscalated"];
    const ids = (s: Received[]) => s.filter((e) => e.data.orderId === f.orderId && CLINIC_TYPES.includes(e.type)).map((e) => e.eventId).sort();
    assert.deepEqual(ids(clinicSink.applied), ids(kiorlySink.applied));
    // a second full drain delivers nothing new
    const before = clinicSink.requests;
    await drain(3);
    assert.equal(clinicSink.requests, before, "nothing re-sent once SENT");
    // content is retrieved through the scoped API: the ordering clinic gets v2; v1 stays retrievable for audit; another clinic client of the same lab does not
    assert.equal((await post(t, clinic, `/integration/v1/reports/${v2}/pdf`, undefined, { method: "GET" })).status, 200);
    assert.equal((await post(t, clinicB, `/integration/v1/reports/${v2}/pdf`, undefined, { method: "GET" })).status, 404, "another partner clinic of the same lab cannot read this order's report");
  });

  it("G-XP-05: a direct clinic order receives the structured values under KIORLY_CLINIC_IMPORT; the corrected values replace the old ones; Kiorly gets no copy without vault consent", async () => {
    const f = await releasedOrder("g01_struct_1");
    const v2 = await correct(f.orderId, 140);
    await release(v2);
    await drain(6);
    const st = clinicSink.applied.filter((e) => e.type === "LabStructuredResultsShared" && e.data.orderId === f.orderId);
    assert.deepEqual(st.map((e) => e.data.reportVersion), [1, 2], "one structured event per version, v1 first");
    for (const e of st) {
      assert.equal(validateEvent(e.type, e.envelope).valid, true, JSON.stringify(validateEvent(e.type, e.envelope)));
      assert.deepEqual([e.data.consentEvidence.channel, e.data.consentEvidence.scope], ["KIORLY_CLINIC_IMPORT", ["KIORLY_CLINIC_IMPORT"]]);
      assert.equal(e.data.labOrderId, "g01_struct_1", "placed by the Clinic's own order id");
      assert.match(e.data.patientRef, /^pat_g01_/, "the clinic's opaque patient reference, never identity data");
      assert.ok(!/Synthetic Patient|\+2010000044|1980-01-01/.test(JSON.stringify(e.data)));
    }
    const s = clinicSink.state.get(f.orderId)!;
    assert.deepEqual([s.values?.reportId, s.values?.version], [v2, 2], "the clinic holds the corrected version's values");
    assert.equal(s.values!.items.find((i: any) => i.testCode === "GLU")?.value, 140, "the corrected value replaced the original");
    // the relay order of events per order: release v2, then its values, then the correction notice
    const seq = clinicSink.applied.filter((e) => e.data.orderId === f.orderId && e.data.reportVersion === 2).map((e) => e.type);
    assert.deepEqual(seq, ["LabResultReleased", "LabStructuredResultsShared", "LabReportCorrected"]);
    assert.equal(kiorlySink.applied.filter((e) => e.type === "LabStructuredResultsShared" && e.data.orderId === f.orderId).length, 0, "no vault consent: Kiorly receives no values");
    // idempotent: a repeated release of the same version adds no second structured row
    await call(t, "POST", `/reports/${v2}/release`, { token: T().RECEPTION, body: { channels: ["KIORLY_CLINIC_IMPORT"] } });
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: "LabStructuredResultsShared", orderingKey: `order:${f.orderId}` } }), 2);
  });

  it("G-XP-05: structured values to the clinic follow the import consent: withdrawn before dispatch => suppressed and audited; no clinic channel => never written; flag off => never written", async () => {
    const f = await releasedOrder("g01_struct_wd", ["KIORLY_CLINIC_IMPORT", "PRINTED"]);
    assert.equal((await call(t, "PUT", `/orders/${f.orderId}/consent`, { token: T().RECEPTION, body: { channels: ["PRINTED"] } })).status, 200);
    await drain(3);
    assert.equal(clinicSink.applied.filter((e) => e.data.orderId === f.orderId && e.type === "LabStructuredResultsShared").length, 0);
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { orgId: lab.orgId, type: "LabStructuredResultsShared", target: { startsWith: "CLINIC:" }, orderingKey: `order:${f.orderId}` } });
    assert.equal(row.status, "SUPPRESSED");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "outbox.suppressed_no_consent", entityId: row.id } }));
    const g = await clinicOrder("g01_struct_nochan", ["PRINTED"]);
    await toProcessing(t, lab, g);
    await enterAndTechValidate(t, lab, g.orderId, NORMAL);
    await release(await validateAndSign(g.orderId), ["PRINTED"]);
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: "LabStructuredResultsShared", orderingKey: `order:${g.orderId}` } }), 0);
    process.env.LAB_CLINIC_EVENTS = "";
    try {
      const h = await releasedOrder("g01_struct_off");
      assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: "LabStructuredResultsShared", orderingKey: `order:${h.orderId}` } }), 0);
    } finally { process.env.LAB_CLINIC_EVENTS = "on"; }
  });

  it("ordering: while the release of v1 is undelivered, the correction of the same order waits; it never overtakes", async () => {
    const f = await clinicOrder("g01_order_1");
    await toProcessing(t, lab, f);
    await enterAndTechValidate(t, lab, f.orderId, NORMAL);
    const v1 = await validateAndSign(f.orderId);
    await release(v1);
    const v2 = await correct(f.orderId, 150);
    await release(v2);
    clinicSink.setAlwaysFail(true);
    await drain(2);
    const rows = await t.prisma.outboxEvent.findMany({ where: { orgId: lab.orgId, target: { startsWith: "CLINIC:" }, orderingKey: `order:${f.orderId}` }, orderBy: { seq: "asc" } });
    const head = rows.findIndex((r) => r.status !== "SENT");
    assert.ok(head >= 0 && rows[head]!.attempts >= 1, "the first undelivered row of the order is attempted");
    for (const r of rows.slice(head + 1)) assert.equal(r.attempts, 0, `${r.type} v${r.sequence ?? "-"} waits behind its predecessor`);
    assert.ok(rows.slice(head + 1).some((r) => r.type === "LabReportCorrected"), "the correction is among the waiting rows");
    clinicSink.setAlwaysFail(false);
    await drain(6);
    const seq = clinicSink.applied.filter((e) => e.data.orderId === f.orderId && e.type !== "LabOrderStatusChanged").map((e) => `${e.type}:${e.data.reportVersion}`);
    assert.equal(seq[0], "LabResultReleased:1");
    assert.ok(seq.indexOf("LabReportCorrected:2") > 0);
    assert.equal(new Set(seq).size, seq.length, "each exactly once");
  });

  it("revocation flows to Kiorly and the ordering Clinic; the scoped API stops serving the revoked version", async () => {
    const f = await releasedOrder("g01_revoke_1");
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: "SINGLE_SIGNATORY" } });
    const r = await call(t, "POST", `/reports/${f.v1}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "attached to the wrong patient record", reasonCode: "WRONG_PATIENT" } });
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: null } });
    assert.equal(r.body.status, "REVOKED", JSON.stringify(r.body));
    await drain(4);
    for (const sink of [clinicSink, kiorlySink]) {
      const rv = sink.applied.filter((e) => e.type === "LabReportRevoked" && e.data.orderId === f.orderId);
      assert.equal(rv.length, 1);
      assert.equal(rv[0]!.data.reasonCode, "WRONG_PATIENT");
      assert.ok(!JSON.stringify(rv[0]!.data).includes("wrong patient record"), "free text stays in the lab");
      assert.deepEqual(sink.state.get(f.orderId)!.revoked, [f.v1]);
    }
    const pdf = await post(t, clinic, `/integration/v1/reports/${f.v1}/pdf`, undefined, { method: "GET" });
    assert.equal(pdf.status, 410, JSON.stringify(pdf.body));
    assert.equal(pdf.body.code, "REPORT_REVOKED");
  });

  it("critical escalation reaches the ordering Clinic (ids and level only)", async () => {
    const f = await clinicOrder("g01_crit_1");
    await toProcessing(t, lab, f);
    await enterAndTechValidate(t, lab, f.orderId, { ...NORMAL, GLU: 600 });
    const alert = await t.prisma.criticalAlert.findFirst({ where: { orgId: lab.orgId, orderId: f.orderId } });
    assert.ok(alert, "a critical alert was raised");
    await t.critical.sweep(new Date(Date.now() + 24 * 3_600_000), { orgId: lab.orgId });
    await drain(4);
    const crit = clinicSink.applied.filter((e) => e.type === "LabCriticalEscalated" && e.data.orderId === f.orderId);
    assert.ok(crit.length >= 1, "escalation delivered to the ordering clinic");
    assert.deepEqual(Object.keys(crit[0]!.data).sort(), ["alertId", "labOrderId", "level", "orderId"], "ids and level only (labOrderId = the Clinic's own order id)");
    assert.equal(new Set(crit.map((e) => e.eventId)).size, crit.length);
  });

  it("consent revocation: a clinic whose import consent was withdrawn before dispatch receives nothing, and the scoped API refuses the content", async () => {
    const f = await releasedOrder("g01_consent_1", ["KIORLY_CLINIC_IMPORT", "PRINTED"]);
    const c = await call(t, "PUT", `/orders/${f.orderId}/consent`, { token: T().RECEPTION, body: { channels: ["PRINTED"] } });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    await drain(3);
    assert.equal(clinicSink.applied.filter((e) => e.data.orderId === f.orderId && e.type === "LabResultReleased").length, 0, "no release sent after consent withdrawal");
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { orgId: lab.orgId, type: "LabResultReleased", target: { startsWith: "CLINIC:" }, orderingKey: `order:${f.orderId}` } });
    assert.equal(row.status, "SUPPRESSED");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "outbox.suppressed_no_consent", entityId: row.id } }));
    const pdf = await post(t, clinic, `/integration/v1/reports/${f.v1}/pdf`, undefined, { method: "GET" });
    assert.equal(pdf.status, 403);
    assert.equal(pdf.body.code, "CONSENT_REQUIRED");    // a later revocation notice is not sent to a clinic that never received the report
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: "SINGLE_SIGNATORY" } });
    assert.equal((await call(t, "POST", `/reports/${f.v1}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "attached to the wrong patient record", reasonCode: "WRONG_PATIENT" } })).body.status, "REVOKED");
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: null } });
    await drain(3);
    assert.equal(clinicSink.applied.filter((e) => e.data.orderId === f.orderId && e.type === "LabReportRevoked").length, 0, "no notice about a report the clinic never got");
    assert.ok(kiorlySink.applied.some((e) => e.data.orderId === f.orderId && e.type === "LabReportRevoked"), "Kiorly still gets it");
  });

  it("an order released without the clinic channel is not sent to the clinic at all", async () => {
    const f = await clinicOrder("g01_nochan_1", ["PRINTED"]);
    await toProcessing(t, lab, f);
    await enterAndTechValidate(t, lab, f.orderId, NORMAL);
    const v1 = await validateAndSign(f.orderId);
    await release(v1, ["PRINTED"]);
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: "LabResultReleased", target: { startsWith: "CLINIC:" }, orderingKey: `order:${f.orderId}` } }), 0);
  });

  it("dead letter after the horizon (F-03: wall-clock, set to 5 min here) holds the order's later events; replay is scoped to the organisation, needs ops.inbox.replay and a reason, is audited, then delivers in order once", async () => {
    const f = await releasedOrder("g01_dlq_1");
    clinicSink.setAlwaysFail(true);
    const horizon = process.env.OUTBOX_DEAD_AFTER_MS;
    process.env.OUTBOX_DEAD_AFTER_MS = "300000"; // F-03: a row is a dead letter once older than the horizon, not after N attempts (drain steps the clock by hours)
    try { await drain(12); } finally { if (horizon === undefined) delete process.env.OUTBOX_DEAD_AFTER_MS; else process.env.OUTBOX_DEAD_AFTER_MS = horizon; }
    const dead = await call(t, "GET", "/ops/outbox/dead-letters", { token: T().OWNER });
    assert.equal(dead.status, 200);
    const mine = dead.body.filter((d: any) => d.orderingKey === `order:${f.orderId}` && d.target.startsWith("CLINIC:"));
    assert.ok(mine.length >= 1, JSON.stringify(dead.body));
    for (const d of mine) { assert.ok(d.deadLetteredAt); assert.ok(d.attempts >= 1); assert.ok(!("payload" in d), "the operator list shows no payload"); }
    // the release itself never got an attempt: it waits behind the dead head of its order
    const rel = await t.prisma.outboxEvent.findFirstOrThrow({ where: { orgId: lab.orgId, type: "LabResultReleased", target: { startsWith: "CLINIC:" }, orderingKey: `order:${f.orderId}` } });
    assert.deepEqual([rel.status, rel.attempts], ["PENDING", 0]);
    // the operator sees which orders are held, and by which row (head of line), without reading payloads
    const blocked = await call(t, "GET", "/ops/outbox/blocked", { token: T().OWNER });
    assert.equal(blocked.status, 200);
    const b = blocked.body.find((x: any) => x.orderingKey === `order:${f.orderId}` && x.target.startsWith("CLINIC:"));
    assert.ok(b && b.waiting >= 1 && b.headStatus === "FAILED", JSON.stringify(blocked.body));
    assert.ok(!("payload" in b));
    assert.equal((await call(t, "GET", "/ops/outbox/blocked", { token: T().RECEPTION })).status, 403);
    assert.ok(!(await call(t, "GET", "/ops/outbox/blocked", { token: other.tokens.OWNER })).body.some((x: any) => x.orderingKey === `order:${f.orderId}`), "another organisation sees nothing");
    const ids = mine.map((d: any) => d.id);
    assert.equal((await call(t, "GET", "/ops/outbox/dead-letters", { token: T().RECEPTION })).status, 403);
    assert.equal((await call(t, "POST", "/ops/outbox/replay", { token: T().RECEPTION, body: { ids, reason: "clinic receiver fixed" } })).status, 403);
    assert.equal((await call(t, "POST", "/ops/outbox/replay", { token: T().OWNER, body: { ids } })).status, 400, "a reason is required");
    const cross = await call(t, "POST", "/ops/outbox/replay", { token: other.tokens.OWNER, body: { ids, reason: "not my organisation" } });
    assert.ok(cross.body.results.every((r: any) => r.outcome === "NOT_FOUND"), "another organisation cannot replay them");
    clinicSink.setAlwaysFail(false);
    const ok = await call(t, "POST", "/ops/outbox/replay", { token: T().OWNER, body: { ids, reason: "clinic receiver fixed" } });
    assert.ok(ok.body.results.every((r: any) => r.outcome === "REQUEUED"), JSON.stringify(ok.body));
    assert.ok((await call(t, "POST", "/ops/outbox/replay", { token: T().OWNER, body: { ids, reason: "again please" } })).body.results.every((r: any) => r.outcome === "NOT_DEAD"), "a requeued row is not replayed twice");
    for (const id of ids) assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "outbox.replay", entityId: id } }));
    await drain(4);
    const seq = clinicSink.applied.filter((e) => e.data.orderId === f.orderId).map((e) => e.type);
    assert.equal(seq.filter((x) => x === "LabResultReleased").length, 1);
    assert.deepEqual(seq.slice(-2), ["LabResultReleased", "LabStructuredResultsShared"], "the release arrives after the replayed status changes, its values right after it (G-XP-05)");
    for (const id of ids) assert.deepEqual(Object.values(await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id }, select: { status: true, replayCount: true } })), ["SENT", 1]);
  });

  it("an order held by a dead letter does not starve the others: 60 waiting rows behind it, a new event of another order is still sent in the next sweep", async () => {
    const dead = await t.prisma.outboxEvent.create({ data: { orgId: other.orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", aggregateId: "g01-starve", payload: {}, status: "FAILED", orderingKey: "order:g01-starve", target: "KIORLY", deadLetteredAt: new Date() } });
    for (let i = 0; i < 60; i++) await t.prisma.outboxEvent.create({ data: { orgId: other.orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", aggregateId: "g01-starve", payload: {}, status: "PENDING", orderingKey: "order:g01-starve", target: "KIORLY", nextAttemptAt: new Date(0) } });
    const f = await releasedOrder("g01_starve_1");
    await t.outbox.dispatchDue(new Date(Date.now() + 3_600_000), 50);
    await t.outbox.dispatchDue(new Date(Date.now() + 7_200_000), 50);
    assert.ok(kiorlySink.applied.some((e) => e.data.orderId === f.orderId), "the other order's events were sent");
    assert.equal(await t.prisma.outboxEvent.count({ where: { orderingKey: "order:g01-starve", status: "PENDING", attempts: { gt: 0 } } }), 0, "the held rows were not attempted");
    await t.prisma.outboxEvent.deleteMany({ where: { orderingKey: "order:g01-starve" } });
    void dead;
  });

  it("clinic delivery is OFF by default: without LAB_CLINIC_EVENTS=on only Kiorly rows are written", async () => {
    process.env.LAB_CLINIC_EVENTS = "";
    try {
      const f = await releasedOrder("g01_off_1");
      assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, target: { startsWith: "CLINIC:" }, orderingKey: `order:${f.orderId}` } }), 0);
      assert.ok(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, target: "KIORLY", orderingKey: `order:${f.orderId}` } }) > 0);
    } finally { process.env.LAB_CLINIC_EVENTS = "on"; }
  });

  it("standalone mode: Kiorly offline is irrelevant, the lab releases and corrects with no outbox rows at all", async () => {
    const sa = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: sa.orgId }, data: { integrationMode: "STANDALONE" } });
    const r = await call(t, "POST", "/orders", { token: sa.tokens.RECEPTION, body: { patient: { fullName: "Standalone Synthetic", phone: "+201000004409", sex: "F", dateOfBirth: "1990-01-01" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } });
    const f = { orderId: r.body.id, specimens: r.body.specimens.map((s: any) => ({ id: s.id, barcode: s.barcode })) };
    await toProcessing(t, sa, f as any);
    await qcPass(t, sa, sa.instruments.bench, ["GLU"]);
    await enterAndTechValidate(t, sa, f.orderId, NORMAL);
    await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: sa.tokens.AUTHORIZED_SIGNATORY });
    const v1 = (await call(t, "POST", `/orders/${f.orderId}/reports`, { token: sa.tokens.AUTHORIZED_SIGNATORY })).body.id;
    assert.equal((await call(t, "POST", `/reports/${v1}/release`, { token: sa.tokens.RECEPTION, body: { channels: ["PRINTED"] } })).status, 201);
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: sa.orgId } }), 0);
  });
});
