import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { validateEvent } from "@kiorly/contracts";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, qcPass, toProcessing } from "./helpers/app";
import { post } from "./helpers/hmac";
import { consumer } from "./helpers/event-sinks";
import { resetBreakers } from "../src/common/outbound-breaker";

/**
 * Lab closure flow (2 Dec 2026), one chained scenario on a private database with synthetic data, real HTTP consumer fixtures for the ordering Clinic and Kiorly:
 * Clinic electronic order -> signed intake -> Clinic places the order (duplicate refused as a repeat) -> sample custody and accession -> QC -> simulated analyser
 * result (fixture, no hardware) -> critical value raised, escalated, acknowledged by the Clinic (replay is a duplicate) -> validation, signature, release ->
 * events at the Clinic -> correction after release -> revocation -> invoice and payment with ledger checks (payment never releases anything) -> cross-tenant refusals.
 * Lab Network referral and standalone mode have their own suites (lab-network.e2e, g-p0-01-lab-events.e2e).
 */
describe("closure flow: Clinic order to Lab release, correction, revocation and payment, with failure paths", () => {
  let t: TestApp, lab: Lab, other: Lab;
  let clinic: { id: string; key: string; secret: string };
  let kx: { id: string; key: string; secret: string; webhookSecret: string };
  let otherClinic: { id: string; key: string; secret: string };
  const SECRET = "synthetic-clinic-issued-secret-0002";
  const clinicSink = consumer("clinic", () => SECRET);
  const marketplaceSink = consumer("kiorex", () => kx.webhookSecret);
  const saved: Record<string, string | undefined> = {};
  const T = () => lab.tokens;
  const drain = async (n = 6) => { for (let i = 0; i < n; i++) { resetBreakers(); /* sweeps run back to back on a simulated clock: no real cool-down passes */ await t.outbox.dispatchDue(new Date(Date.now() + 3_600_000 * (i + 1)), 500); } };
  const ofOrder = (type: string) => clinicSink.applied.filter((e) => e.type === type && e.data.orderId === state.orderId);
  const state: { eoEventId: string; orderId: string; specimens: { id: string; barcode: string }[]; v1: string; v2: string; alertId: string; invoiceId: string } = { eoEventId: "", orderId: "", specimens: [], v1: "", v2: "", alertId: "", invoiceId: "" };
  const LO = `lo_close_${randomUUID().slice(0, 8)}`;
  const issued = () => ({
    eventId: `evt_${randomUUID()}`, type: "LabOrderIssued", aggregateType: "LabOrderDocument", aggregateId: LO, target: "KIOREX", occurredAt: new Date().toISOString(),
    data: { labOrderId: LO, issuerKind: "KIORLY_CLINIC", encounterId: "enc_close", clinicId: "clinic_close", patientRef: `sub_${LO}`, version: 1, priority: "ROUTINE", collectionType: "LAB_VISIT", tests: [{ code: "CBC", nameEn: "Complete blood count" }, { code: "GLU", nameEn: "Fasting glucose" }], issuedAt: new Date(Date.now() - 60_000).toISOString(), digestSha256: "c".repeat(64), trustLevel: "PLATFORM_ATTESTED", prescriber: { id: "dr_close", name: "Dr Synthetic Close", licenceNo: "SYN-LIC-9", licenceVerified: true, profession: "PHYSICIAN", specialty: "Internal medicine" }, consentToken: "ct_synthetic_close" },
  });
  const placeOrder = () => post(t, clinic, "/integration/v1/orders", { sourceRef: `cl_${LO}`, patient: { ...PATIENT, fullName: "Closure Flow Synthetic", phone: "+201000005501", externalId: `sub_${LO}` }, identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["KIORLY_CLINIC_IMPORT", "PRINTED"], referringDoctor: { name: "Dr Synthetic Close", ref: "dr_close", phone: "+201000005502" }, electronicOrder: { labOrderId: LO, version: 1, digestSha256: "c".repeat(64) } });

  before(async () => {
    for (const k of ["KIORLY_MODE", "LAB_CLINIC_EVENTS"]) saved[k] = process.env[k];
    process.env.KIORLY_MODE = "real"; process.env.LAB_CLINIC_EVENTS = "on";
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    kx = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIOREX_BOOKING", kiorexBaseUrl: await marketplaceSink.listen() } })).body;
    clinic = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    otherClinic = (await call(t, "POST", "/integration-clients", { token: other.tokens.OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    const url = `${await clinicSink.listen()}/marketplace/v1/lab-order-documents/events`;
    assert.equal((await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().OWNER, body: { callbackUrl: url, callbackKey: "kc_synthetic_close", callbackSecret: SECRET } })).status, 200);
  });
  after(async () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    clinicSink.server.close(); marketplaceSink.server.close(); await t.close();
  });

  it("1. the Clinic's electronic order arrives signed; a replayed webhook (same event id) is a duplicate; an unsigned call is refused", async () => {
    const e = issued(); state.eoEventId = e.eventId;
    const r = await post(t, clinic, "/integration/v1/lab-order-events", e);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual([r.body.duplicate, r.body.status], [false, "AVAILABLE"]);
    assert.equal((await post(t, clinic, "/integration/v1/lab-order-events", e)).body.duplicate, true, "replayed webhook");
    assert.equal((await call(t, "POST", "/integration/v1/lab-order-events", { body: e })).status, 401, "unsigned");
    assert.equal(await t.prisma.electronicLabOrder.count({ where: { orgId: lab.orgId, labOrderId: LO } }), 1);
  });

  it("2. the Clinic places the order against it; the same order again is a repeat, never a second order; the ordering client is recorded", async () => {
    const r = await placeOrder();
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.created, true);
    state.orderId = r.body.orderId;
    const dup = await placeOrder();
    assert.deepEqual([dup.status, dup.body.created, dup.body.orderId], [200, false, state.orderId], "duplicate order");
    const o = await t.prisma.labOrder.findUniqueOrThrow({ where: { id: state.orderId }, include: { specimens: true } });
    assert.equal(o.sourceClientId, clinic.id);
    assert.equal(await t.prisma.labOrder.count({ where: { orgId: lab.orgId, sourceRef: `cl_${LO}` } }), 1);
    state.specimens = o.specimens.map((s) => ({ id: s.id, barcode: s.barcode }));
    assert.equal((await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: LO } })).status, "ACCEPTED");
  });

  it("3. sample custody and accession: wrong label blocked, chain recorded, the Clinic sees the custody through its signed API (no PHI)", async () => {
    const wrong = await call(t, "POST", `/specimens/${state.specimens[0]!.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: "NOT-THIS-LABEL" } });
    assert.ok(wrong.status >= 400, "a wrong scan never records custody");
    await toProcessing(t, lab, { orderId: state.orderId, order: {}, specimens: state.specimens });
    const chain = await call(t, "GET", `/specimens/${state.specimens[0]!.id}/custody`, { token: T().TECHNOLOGIST });
    assert.deepEqual(chain.body.map((e: any) => e.type), ["LABEL_MISMATCH_BLOCKED", "COLLECTED", "RECEIVED", "PROCESSING_STARTED"], "the blocked wrong scan is itself recorded");
    const cust = await post(t, clinic, `/integration/v1/orders/cl_${LO}/custody`, undefined, { method: "GET" });
    assert.equal(cust.status, 200, JSON.stringify(cust.body));
    assert.ok(cust.body.specimens.every((s: any) => s.accessionNumber), "accessioned");
    assert.ok(!/Closure Flow Synthetic|\+2010000055/.test(JSON.stringify(cust.body)));
  });

  it("4. QC then a simulated analyser result (fixture only) through the normal ingest path; a replay adds nothing", async () => {
    await qcPass(t, lab, lab.instruments.astm, ["HB", "WBC", "PLT"]);
    await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    const cbcItem = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId: state.orderId, test: { code: "CBC" } } });
    const cbcSpecimen = { id: cbcItem.specimenId };
    assert.ok(cbcSpecimen.id, "the CBC specimen");
    const sim = await call(t, "POST", "/analyzers/simulate", { token: T().TECHNOLOGIST, body: { instrumentId: lab.instruments.astm, specimenId: cbcSpecimen!.id } });
    assert.equal(sim.status, 201, JSON.stringify(sim.body)); assert.equal(sim.body.outcome.status, "PARSED");
    assert.equal((await call(t, "POST", "/analyzers/simulate", { token: T().TECHNOLOGIST, body: { instrumentId: lab.instruments.astm, specimenId: cbcSpecimen!.id } })).status, 400, "nothing left to simulate");
    const results = (await call(t, "GET", `/orders/${state.orderId}/results`, { token: T().TECHNOLOGIST })).body;
    const analyser = results.filter((r: any) => r.source === "ANALYZER_ASTM");
    assert.equal(analyser.length, 3);
    for (const r of analyser) assert.equal((await call(t, "POST", `/results/${r.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} })).status, 201);
  });

  it("5. critical value: raised on entry, escalated to the ordering Clinic (ids and level only), acknowledged by the Clinic once; a replayed acknowledgement is a duplicate", async () => {
    const o = (await call(t, "GET", `/orders/${state.orderId}`, { token: T().TECHNOLOGIST })).body;
    const gluItem = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId: state.orderId, test: { code: "GLU" } } });
    const glu = o.items.find((i: any) => i.id === gluItem.id);
    const test = (await call(t, "GET", `/catalogue/tests/${glu.testId}`, { token: T().TECHNOLOGIST })).body;
    const e = await call(t, "POST", "/results", { token: T().TECHNOLOGIST, body: { orderItemId: glu.id, analyteId: test.analytes[0].analyteId, instrumentId: lab.instruments.bench, value: 650 } });
    assert.equal(e.status, 201, JSON.stringify(e.body));
    const alert = await t.prisma.criticalAlert.findFirstOrThrow({ where: { orgId: lab.orgId, resultId: e.body.id } });
    state.alertId = alert.id;
    await t.critical.sweep(new Date(Date.now() + 24 * 3_600_000), { orgId: lab.orgId });
    await drain();
    const esc = ofOrder("LabCriticalEscalated");
    assert.ok(esc.length >= 1, "escalation reached the ordering clinic");
    assert.ok(esc.every((x) => validateEvent(x.type, x.envelope).valid && !/650|value/.test(JSON.stringify(x.data))));
    const ack = { eventId: `evt_ack_${randomUUID()}`, type: "LabCriticalAcknowledged", aggregateType: "CriticalAlert", aggregateId: alert.id, target: "KIOREX", occurredAt: new Date().toISOString(), data: { alertId: alert.id, orderId: state.orderId, labOrderId: LO, clinicId: "clinic_close", acknowledgedBy: { id: "dr_close", role: "DOCTOR" }, acknowledgedAt: new Date().toISOString(), channel: "CLINIC_UI" } };
    const a1 = await post(t, clinic, "/integration/v1/critical-acknowledgements", ack);
    assert.equal(a1.status, 200, JSON.stringify(a1.body)); assert.deepEqual([a1.body.acknowledged, a1.body.duplicate], [true, false]);
    const a2 = await post(t, clinic, "/integration/v1/critical-acknowledgements", ack);
    assert.equal(a2.body.duplicate, true, "replayed acknowledgement");
    assert.equal((await post(t, otherClinic, "/integration/v1/critical-acknowledgements", ack)).status, 404, "another organisation's client cannot acknowledge it");
    // the critical value still needs the second person and technical validation like any manual result
    assert.equal((await call(t, "POST", `/results/${e.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 650 } })).status, 201);
    assert.equal((await call(t, "POST", `/results/${e.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} })).status, 201);
  });

  it("6. validation, signature and release on the clinic channel; Kiorly and the Clinic receive LabResultReleased v1 once, signed, without values", async () => {
    const mv = await call(t, "POST", `/orders/${state.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    assert.ok(mv.body.every((r: any) => r.ok), JSON.stringify(mv.body));
    const s = await call(t, "POST", `/orders/${state.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(s.status, 201, JSON.stringify(s.body)); state.v1 = s.body.id;
    assert.equal((await call(t, "POST", `/reports/${state.v1}/release`, { token: T().RECEPTION, body: { channels: ["KIORLY_CLINIC_IMPORT", "PRINTED"] } })).status, 201);
    await drain();
    const rel = ofOrder("LabResultReleased");
    assert.deepEqual(rel.map((e) => e.data.reportVersion), [1]);
    assert.ok(marketplaceSink.applied.some((e) => e.type === "LabResultReleased" && e.data.orderId === state.orderId));
    assert.ok(!/650|Closure Flow Synthetic/.test(JSON.stringify(rel[0]!.data)));
    assert.equal((await post(t, clinic, `/integration/v1/reports/${state.v1}/pdf`, undefined, { method: "GET" })).status, 200, "content through the scoped API");
    assert.equal((await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: LO } })).status, "FULFILLED");
  });

  it("7. correction after release: one LabReportCorrected and one LabResultReleased v2 at the Clinic, after v1", async () => {
    const glu = (await call(t, "GET", `/orders/${state.orderId}/results`, { token: T().TECHNOLOGIST })).body.find((r: any) => r.status === "RELEASED" && Number(r.valueNumeric ?? r.value) === 650);
    assert.ok(glu, "the released critical result");
    const c = await call(t, "POST", `/results/${glu.id}/correct`, { token: T().TECHNOLOGIST, body: { value: 65, reason: "transcription error in entry" } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    await call(t, "POST", `/results/${c.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 65 } });
    await call(t, "POST", `/results/${c.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
    await call(t, "POST", `/results/${c.body.id}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    const v2 = await call(t, "POST", `/orders/${state.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(v2.status, 201, JSON.stringify(v2.body)); state.v2 = v2.body.id;
    assert.equal((await call(t, "POST", `/reports/${state.v2}/release`, { token: T().RECEPTION, body: { channels: ["KIORLY_CLINIC_IMPORT"] } })).status, 201);
    await drain(); await drain();
    assert.deepEqual(ofOrder("LabResultReleased").map((e) => e.data.reportVersion), [1, 2]);
    const corr = ofOrder("LabReportCorrected");
    assert.equal(corr.length, 1); assert.deepEqual([corr[0]!.data.reportId, corr[0]!.data.reportVersion], [state.v2, 2]);
    assert.deepEqual(clinicSink.state.get(state.orderId)!.superseded, [state.v1]);
  });

  it("8. revocation of the corrected version reaches the Clinic and Kiorly once; the scoped API answers 410 for it", async () => {
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: "SINGLE_SIGNATORY" } });
    const r = await call(t, "POST", `/reports/${state.v2}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "wrong document was attached", reasonCode: "WRONG_DOCUMENT" } });
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: null } });
    assert.equal(r.body.status, "REVOKED", JSON.stringify(r.body));
    await drain();
    assert.equal(ofOrder("LabReportRevoked").length, 1);
    assert.equal(marketplaceSink.applied.filter((e) => e.type === "LabReportRevoked" && e.data.orderId === state.orderId).length, 1);
    assert.equal((await post(t, clinic, `/integration/v1/reports/${state.v2}/pdf`, undefined, { method: "GET" })).status, 410);
  });

  it("9. invoice and payment: exact money, one ledger entry per payment, a replayed payment posts once, debits equal credits; paying never releases or validates anything", async () => {
    const inv = await call(t, "POST", `/orders/${state.orderId}/invoice`, { token: T().RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body)); state.invoiceId = inv.body.id;
    const releasesBefore = await t.prisma.releaseRecord.count({ where: { orgId: lab.orgId } });
    const key = `pay-close-${randomUUID()}`;
    const p1 = await call(t, "POST", `/invoices/${state.invoiceId}/payments`, { token: T().FINANCE, headers: { "idempotency-key": key }, body: { method: "CASH", amount: Number(inv.body.total) } });
    assert.equal(p1.status, 201, JSON.stringify(p1.body));
    const p2 = await call(t, "POST", `/invoices/${state.invoiceId}/payments`, { token: T().FINANCE, headers: { "idempotency-key": key }, body: { method: "CASH", amount: Number(inv.body.total) } });
    assert.ok(p2.status === 201 || p2.status === 200, JSON.stringify(p2.body));
    assert.equal(await t.prisma.payment.count({ where: { orgId: lab.orgId, invoiceId: state.invoiceId } }), 1, "replayed payment posts once");
    const entries = await t.prisma.ledgerEntry.findMany({ where: { orgId: lab.orgId } });
    const pay = await t.prisma.payment.findFirstOrThrow({ where: { orgId: lab.orgId, invoiceId: state.invoiceId } });
    assert.equal(entries.filter((e) => e.refType === "Payment" && e.refId === pay.id).length, 1);
    const sum = (k: "debit" | "credit") => entries.reduce((m, e) => m.set(e[k], (m.get(e[k]) ?? 0) + Math.round(Number(e.amount) * 100)), new Map<string, number>());
    const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    assert.equal(total(sum("debit")), total(sum("credit")), "debits equal credits");
    const rec = await call(t, "GET", "/billing/reconciliation", { token: T().FINANCE });
    assert.equal(rec.body.reconciled, true, JSON.stringify(rec.body.diffs));
    assert.equal(await t.prisma.releaseRecord.count({ where: { orgId: lab.orgId } }), releasesBefore, "a payment releases nothing");
    const inv2 = await t.prisma.invoice.findUniqueOrThrow({ where: { id: state.invoiceId } });
    assert.equal(Number(inv2.paidTotal), Number(inv2.total));
  });

  it("10. cross-tenant: another laboratory's staff and clients get 404 for this order, its report, its invoice and its dead letters", async () => {
    assert.equal((await call(t, "GET", `/orders/${state.orderId}`, { token: other.tokens.OWNER })).status, 404);
    assert.equal((await call(t, "GET", `/reports/${state.v1}/pdf`, { token: other.tokens.RECEPTION })).status, 404);
    assert.equal((await call(t, "POST", `/reports/${state.v1}/release`, { token: other.tokens.RECEPTION, body: { channels: ["PRINTED"] } })).status, 404);
    assert.equal((await call(t, "GET", `/invoices/${state.invoiceId}`, { token: other.tokens.FINANCE })).status, 404);
    assert.equal((await post(t, otherClinic, `/integration/v1/reports/${state.v1}/pdf`, undefined, { method: "GET" })).status, 404);
    assert.equal((await post(t, otherClinic, `/integration/v1/orders/cl_${LO}/custody`, undefined, { method: "GET" })).status, 404);
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { orgId: lab.orgId } });
    assert.deepEqual((await call(t, "POST", "/ops/outbox/replay", { token: other.tokens.OWNER, body: { ids: [row.id], reason: "cross-tenant probe" } })).body.results, [{ id: row.id, outcome: "NOT_FOUND" }]);
  });
});
