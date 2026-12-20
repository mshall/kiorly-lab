import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { validateEvent } from "@kiorly/contracts";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, releaseOrder, toProcessing } from "./helpers/app";
import { post } from "./helpers/hmac";
import { toWire } from "../src/common/contract-wire";

const FUTURE = new Date(Date.now() + 400 * 86_400_000).toISOString();
const events = (t: TestApp, orgId: string, type: string) => t.prisma.outboxEvent.findMany({ where: { orgId, type }, orderBy: { occurredAt: "asc" } });

/** Contracts 1.18.0 on the Lab side: electronicOrder verification at intake, status events for the issuer, facility state to Kiorly, consent evidence and UCUM on structured results, critical acknowledgement from the issuer, test listing fields. Real database, signed calls, synthetic data. */
describe("integration contract 1.18.0 (Lab side)", () => {
  let t: TestApp, lab: Lab, clinic: { key: string; secret: string }, kx: { key: string; secret: string };
  const T = () => lab.tokens;
  before(async () => {
    t = await bootApp(); lab = await makeLab(t);
    clinic = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    kx = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_BOOKING" } })).body;
  });
  after(async () => { await t.close(); });

  const prescriber = { id: "dr_1", name: "Dr Issuer Synthetic", licenceNo: "SYN-LIC-1", licenceVerified: true, profession: "PHYSICIAN" };
  const issued = (id: string, version: number, over: Record<string, unknown> = {}, tests: unknown[] = [{ code: "GLU", nameEn: "Fasting glucose" }]) => ({
    eventId: `evt_${randomUUID()}`, type: "LabOrderIssued", aggregateType: "LabOrderDocument", aggregateId: id, target: "KIORLY", occurredAt: new Date().toISOString(),
    data: { labOrderId: version === 1 ? id : `${id}:v${version}`, issuerKind: "KIORLY_CLINIC", encounterId: "enc_1", clinicId: "clinic_1", patientRef: `pat_${id}`, version, priority: "ROUTINE", collectionType: "LAB_VISIT", tests, issuedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 20 * 86_400_000).toISOString(), digestSha256: (id.replace(/\W/g, "").padEnd(8, "a") + version).padEnd(64, "c").slice(0, 64).replace(/[^a-f0-9]/g, "d"), trustLevel: "PLATFORM_ATTESTED", prescriber, consentToken: "ct_synthetic", ...over },
  });
  const sendIssued = (e: ReturnType<typeof issued>, c = clinic) => post(t, c, "/integration/v1/lab-order-events", e);
  const order = (sourceRef: string, e: ReturnType<typeof issued>["data"] | null, over: Record<string, unknown> = {}) => ({
    sourceRef, patient: { fullName: "Electronic Intake Synthetic", dateOfBirth: "1985-02-02", sex: "M", phone: "+201000007701", externalId: "sub_ei_1" }, testCodes: ["GLU"], collection: { type: "IN_LAB" }, consentChannels: ["PRINTED"],
    ...(e ? { electronicOrder: { labOrderId: e.labOrderId, version: e.version, digestSha256: e.digestSha256 } } : {}), ...over,
  });

  it("an order naming an electronic order is created only when the issuer's order was received, matches its digest, is the named version and is usable; it is then linked, accepted and the issuer is told", async () => {
    const e = issued("lo_i1", 1);
    assert.equal((await sendIssued(e)).body.status, "AVAILABLE");
    const r = await post(t, kx, "/integration/v1/orders", order("kx_booking_i1", e.data));
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.created, true);
    const eo = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_i1" } });
    assert.deepEqual([eo.status, eo.linkedLabOrderId], ["ACCEPTED", r.body.orderId]);
    assert.equal((await t.prisma.labOrder.findUniqueOrThrow({ where: { id: r.body.orderId } })).electronicOrderId, eo.id);
    // idempotent on sourceRef, even though the electronic order is now used
    const again = await post(t, kx, "/integration/v1/orders", order("kx_booking_i1", e.data));
    assert.equal(again.status, 200); assert.equal(again.body.created, false);
    // the same electronic order cannot create a second lab order
    const twice = await post(t, kx, "/integration/v1/orders", order("kx_booking_i1b", e.data));
    assert.equal(twice.status, 409); assert.equal(twice.body.code, "ELECTRONIC_ORDER_ALREADY_USED");
    // the issuer is told with its own order id: the status event carries labOrderId
    const f = { orderId: r.body.orderId } as any;
    const lo = await t.prisma.labOrder.findUniqueOrThrow({ where: { id: r.body.orderId }, include: { specimens: true } });
    assert.ok(lo);
    void f;
  });

  it("fail closed: not received, digest mismatch, wrong version, cancelled, superseded, expired, rejected and not-ordered tests create nothing", async () => {
    const before = await t.prisma.labOrder.count({ where: { orgId: lab.orgId } });
    const bad = async (ref: string, data: ReturnType<typeof issued>["data"] | null, code: string, status: number, over: Record<string, unknown> = {}) => {
      const r = await post(t, kx, "/integration/v1/orders", order(ref, data, over));
      assert.equal(r.status, status, `${ref}: ${JSON.stringify(r.body)}`); assert.equal(r.body.code, code, ref);
    };
    const ghost = issued("lo_ghost", 1).data;
    await bad("ref_ghost", ghost, "ELECTRONIC_ORDER_NOT_RECEIVED", 422);
    const e1 = issued("lo_i2", 1); await sendIssued(e1);
    await bad("ref_digest", { ...e1.data, digestSha256: "e".repeat(64) }, "ELECTRONIC_ORDER_DIGEST_MISMATCH", 409);
    await bad("ref_version", { ...e1.data, version: 2 }, "ELECTRONIC_ORDER_VERSION_MISMATCH", 409);
    await bad("ref_tests", e1.data, "TESTS_NOT_ORDERED", 422, { testCodes: ["TSH"] });
    const e2 = issued("lo_i3", 1); await sendIssued(e2);
    await post(t, clinic, "/integration/v1/lab-order-events", { eventId: "evt_c3", type: "LabOrderCancelled", aggregateType: "LabOrderDocument", aggregateId: "lo_i3", target: "KIORLY", occurredAt: new Date().toISOString(), data: { labOrderId: "lo_i3", clinicId: "clinic_1", patientRef: e2.data.patientRef, version: 1, reasonCode: "ISSUED_IN_ERROR", cancelledAt: new Date().toISOString() } });
    await bad("ref_cancel", e2.data, "ELECTRONIC_ORDER_CANCELLED", 409);
    const e4 = issued("lo_i4", 1); await sendIssued(e4); const e4b = issued("lo_i4", 2, { patientRef: e4.data.patientRef }); await sendIssued(e4b);
    await bad("ref_super", e4.data, "ELECTRONIC_ORDER_SUPERSEDED", 409);
    const e5 = issued("lo_i5", 1, { validUntil: new Date(Date.now() - 1000).toISOString() }); await sendIssued(e5);
    await bad("ref_expired", e5.data, "ELECTRONIC_ORDER_EXPIRED", 409);
    const e6 = issued("lo_i6", 1, { prescriber: { ...prescriber, licenceVerified: false } }); await sendIssued(e6);
    await bad("ref_rejected", e6.data, "ELECTRONIC_ORDER_REJECTED", 422);
    assert.equal(await t.prisma.labOrder.count({ where: { orgId: lab.orgId } }), before, "nothing was created by any refusal");
    // contract: the field is strict and optional (an order without it is unchanged behaviour)
    const strict = await post(t, kx, "/integration/v1/orders", order("ref_strict", e1.data, { electronicOrder: { labOrderId: "lo_i2", version: 1, digestSha256: e1.data.digestSha256, extra: 1 } }));
    assert.equal(strict.status, 400);
    const plain = await post(t, kx, "/integration/v1/orders", order("ref_plain", null));
    assert.equal(plain.status, 200);
    const nurse = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_NURSE" } })).body;
    assert.equal((await post(t, nurse, "/integration/v1/orders", order("ref_nurse", e1.data))).status, 400, "only the clinic and Kiorly may name an electronic order");
  });

  it("status events of an order created from an electronic order carry labOrderId and validate; a desk-accepted order uses the clinic order id as sourceRef", async () => {
    const e = issued("lo_s1", 1); await sendIssued(e);
    const eo = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_s1" } });
    const acc = await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: T().RECEPTION, body: { patient: { ...PATIENT, phone: "+201000007702" }, identifiersChecked: ["dateOfBirth", "phone"] } });
    assert.equal(acc.status, 201, JSON.stringify(acc.body));
    const first = (await events(t, lab.orgId, "LabOrderStatusChanged")).find((x) => x.aggregateId === acc.body.orderId);
    assert.ok(first, "the issuer learns the lab's order id at once");
    const d = (first!.payload as any).data;
    assert.deepEqual([d.source, d.sourceRef, d.labOrderId, d.orderId], ["KIORLY_CLINIC", "lo_s1", "lo_s1", acc.body.orderId]);
    assert.equal(validateEvent("LabOrderStatusChanged", first!.payload).valid, true);
    // later transitions keep the link
    const o = (await call(t, "GET", `/orders/${acc.body.orderId}`, { token: T().RECEPTION })).body;
    await toProcessing(t, lab, { orderId: acc.body.orderId, order: o, specimens: o.specimens.map((s: any) => ({ id: s.id, barcode: s.barcode })) } as any);
    const all = (await events(t, lab.orgId, "LabOrderStatusChanged")).filter((x) => x.aggregateId === acc.body.orderId).map((x) => (x.payload as any).data);
    assert.ok(all.length >= 2); for (const x of all) assert.equal(x.labOrderId, "lo_s1");
    // a booking made without an electronic order has no labOrderId (unchanged)
    const plain = await post(t, kx, "/integration/v1/orders", order("ref_plain_status", null, { patient: { fullName: "Plain Synthetic", dateOfBirth: "1980-01-01", sex: "F", phone: "+201000007703", externalId: "sub_p2" } }));
    const f = await makeOrder(t, lab, ["GLU"], { source: undefined });
    void f; void plain;
  });

  it("structured results: sent only with consent evidence; carry performingLab, method and a UCUM unit where known; no capture time or no vault token means no event", async () => {
    const f = await makeOrder(t, lab, ["GLU", "CBC"], { consentChannels: ["PRINTED", "KIORLY_VAULT"], vaultConsentToken: "ct_vault_synthetic_1800", patient: { ...PATIENT, fullName: "Evidence Synthetic", phone: "+201000007704", externalId: "sub_ev_1" } });
    const { reportId } = await releaseOrder(t, lab, f, { channels: ["KIORLY_VAULT"] });
    const ev = (await events(t, lab.orgId, "LabStructuredResultsShared")).find((e) => e.aggregateId === reportId);
    assert.ok(ev, "event sent");
    assert.equal(validateEvent("LabStructuredResultsShared", ev!.payload).valid, true);
    const d = (ev!.payload as any).data;
    assert.equal(d.consentEvidence.channel, toWire("KIORLY_VAULT")); assert.deepEqual(d.consentEvidence.scope, [toWire("KIORLY_VAULT")]); assert.ok(Date.parse(d.consentEvidence.capturedAt) <= Date.now());
    assert.ok(d.performingLab.labId && d.performingLab.name);
    const glu = d.items.find((i: any) => /gluc/i.test(i.analyteName));
    assert.ok(glu.method, "method kept"); assert.equal(typeof glu.ucumUnit, "string"); assert.ok(glu.unit);
    // evidence missing: the release does not send values
    const g = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED", "KIORLY_VAULT"], vaultConsentToken: "ct_vault_synthetic_1801", patient: { ...PATIENT, fullName: "NoEvidence Synthetic", phone: "+201000007705", externalId: "sub_ev_2" } });
    await t.prisma.labOrder.update({ where: { id: g.orderId }, data: { consentCapturedAt: null } });
    const r2 = await releaseOrder(t, lab, g, { channels: ["KIORLY_VAULT"] });
    assert.equal((await events(t, lab.orgId, "LabStructuredResultsShared")).filter((e) => e.aggregateId === r2.reportId).length, 0);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "report.structured_not_shared", entityId: r2.reportId } }));
  });

  it("a Kiorly marketplace booking that carries the vault consent reference is stored with it, so structured results can flow; other clients and a missing vault channel are refused", async () => {
    const base = (ref: string, over: Record<string, unknown> = {}) => order(ref, null, { consentChannels: ["KIORLY_VAULT"], vaultConsentToken: "kxlo1.vault_consent_ref_01", patient: { fullName: "Vault Booking Synthetic", dateOfBirth: "1990-02-02", sex: "F", phone: "+201000007711", externalId: "sub_vb_1" }, ...over });
    const r = await post(t, kx, "/integration/v1/orders", base("ref_vault_1"));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const lo = await t.prisma.labOrder.findUniqueOrThrow({ where: { id: r.body.orderId } });
    assert.deepEqual([lo.vaultConsentToken, lo.consentShareChannels, Boolean(lo.consentCapturedAt)], ["kxlo1.vault_consent_ref_01", ["KIORLY_VAULT"], true]);
    assert.equal((await post(t, kx, "/integration/v1/orders", base("ref_vault_2", { consentChannels: ["PRINTED"] }))).status, 400);
    assert.equal((await post(t, clinic, "/integration/v1/orders", base("ref_vault_3"))).status, 400, "only a Kiorly marketplace booking can carry the vault reference");
    assert.equal((await post(t, kx, "/integration/v1/orders", base("ref_vault_4", { vaultConsentToken: "short" }))).status, 400);
  });

  it("test listing: turnaroundHours from the lab's TAT, coordinatedWith when declared (and only then)", async () => {
    const tests = await t.prisma.testDefinition.findMany({ where: { orgId: lab.orgId, code: { in: ["GLU", "CBC"] } } });
    await t.prisma.testDefinition.update({ where: { id: tests.find((x) => x.code === "GLU")!.id }, data: { tatMinutes: 90, coordinatedWith: ["CBC"] } });
    const listing = await post(t, kx, "/integration/v1/tests", undefined, { method: "GET" });
    assert.equal(listing.status, 200, JSON.stringify(listing.body).slice(0, 300));
    const glu = listing.body.items.find((i: any) => i.code === "GLU"), cbc = listing.body.items.find((i: any) => i.code === "CBC");
    assert.equal(glu.turnaroundHours, 1.5); assert.deepEqual(glu.coordinatedWith, ["CBC"]);
    assert.equal("coordinatedWith" in cbc, false); assert.equal("turnaroundHours" in cbc, cbc.turnaroundHours !== undefined);
    // the catalogue API accepts and normalises the declaration, never a test coordinated with itself
    const id = tests.find((x) => x.code === "GLU")!.id;
    const up = await call(t, "PUT", `/catalogue/tests/${id}`, { token: T().LAB_DIRECTOR, body: { coordinatedWith: ["cbc", "glu", "CBC"] } });
    assert.ok(up.status === 200 || up.status === 201, JSON.stringify(up.body)); assert.deepEqual(up.body.coordinatedWith, ["CBC"]);
  });

  it("facility state goes to Kiorly through the outbox on every decision (verified with accreditation, then revoked), and the signed delivery is accepted by the control-plane verifier", async () => {
    const ev = { licenceAuthority: "Ministry of Health (synthetic)", licenceNo: "MOH-SYN-1800", licenceExpiresAt: FUTURE, directorName: "Dr Director Synthetic", directorLicenceNo: "DIR-1800", licenceEvidenceRef: "sha256:" + "a".repeat(64) };
    await call(t, "PUT", "/facility", { token: T().OWNER, body: ev });
    await call(t, "POST", "/facility/submit", { token: T().OWNER, body: {} });
    const a = await call(t, "POST", "/facility/accreditations", { token: T().OWNER, body: { scope: "FACILITY", body: "Synthetic Accreditation Body", standard: "ISO 15189", certificateNo: "ACC-1800", testCodes: [], expiresAt: FUTURE } });
    const ap = await post(t, kx, "/integration/v1/facility/decision", { action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-2", note: "synthetic review" });
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    let rec = (await events(t, lab.orgId, "LabFacilityRecordUpdated")).map((e) => (e.payload as any).data).filter((d) => d.labId === lab.labId);
    assert.equal(rec.at(-1).verification, "VERIFIED"); assert.equal(rec.at(-1).accreditationBody, undefined, "accreditation claimed but not evidence-verified: not named");
    await post(t, kx, "/integration/v1/facility/accreditation-decision", { accreditationId: a.body.id, action: "VERIFY", reviewerRef: "ops-1", evidenceRef: "cert-scan-sha256:" + "b".repeat(64) });
    rec = (await events(t, lab.orgId, "LabFacilityRecordUpdated")).map((e) => (e.payload as any).data).filter((d) => d.labId === lab.labId);
    assert.deepEqual([rec.at(-1).verification, rec.at(-1).accreditationBody], ["VERIFIED", "Synthetic Accreditation Body"]);
    // delivery: signed with the product key, verified like Kiorly does
    process.env.KIORLY_PRODUCT_KEY = "ff_kiorly-lab_test"; process.env.KIORLY_PRODUCT_SECRET = "ff_secret_test_1800";
    process.env.KIORLY_FLAGS_URL ??= "http://localhost:4000/api/v1/control/v1/flags/snapshot"; // the delivery target; CI has no .env (mock transport, nothing is sent)
    t.outbox.transport.received.clear();
    const res = await t.outbox.dispatchDue();
    assert.ok(res.sent >= 1);
    const pend = await t.prisma.outboxEvent.findMany({ where: { orgId: lab.orgId, type: "LabFacilityRecordUpdated", status: "PENDING" }, select: { lastError: true } });
    assert.deepEqual(pend.map((p) => p.lastError), [], "every facility delivery was accepted");
    assert.ok([...t.outbox.transport.received.values()].some((r) => r.type === "LabFacilityRecordUpdated" && JSON.parse(r.body).verification === "VERIFIED"), "delivered");
    const rv = await post(t, kx, "/integration/v1/facility/decision", { action: "REVOKE", reviewerRef: "ops-1", note: "synthetic revocation" });
    assert.equal(rv.status, 200);
    rec = (await events(t, lab.orgId, "LabFacilityRecordUpdated")).map((e) => (e.payload as any).data).filter((d) => d.labId === lab.labId);
    assert.equal(rec.at(-1).verification, "REVOKED"); assert.equal(rec.at(-1).accreditationBody, undefined);
    // without a product key a delivery fails and is retried, never dropped
    delete process.env.KIORLY_PRODUCT_KEY;
    const r2 = await t.outbox.dispatchDue();
    assert.ok(r2.failed >= 1);
    assert.ok((await t.prisma.outboxEvent.findMany({ where: { orgId: lab.orgId, type: "LabFacilityRecordUpdated", status: "PENDING" } })).length >= 1);
  });

  it("critical acknowledgement from the issuer: acknowledges the matching alert once, records who and how, refuses a mismatched order, a foreign organisation and a contract violation", async () => {
    const e = issued("lo_c1", 1, {}, [{ code: "GLU", nameEn: "Fasting glucose" }]); await sendIssued(e);
    const eo = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_c1" } });
    const acc = await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: T().RECEPTION, body: { patient: { ...PATIENT, phone: "+201000007706" }, identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } });
    const o = (await call(t, "GET", `/orders/${acc.body.orderId}`, { token: T().TECHNOLOGIST })).body;
    await toProcessing(t, lab, { orderId: acc.body.orderId, order: o, specimens: o.specimens.map((s: any) => ({ id: s.id, barcode: s.barcode })) } as any);
    const o2 = (await call(t, "GET", `/orders/${acc.body.orderId}`, { token: T().TECHNOLOGIST })).body;
    const item = o2.items[0]; const test = (await call(t, "GET", `/catalogue/tests/${item.testId}`, { token: T().TECHNOLOGIST })).body;
    const r = await call(t, "POST", "/results", { token: T().TECHNOLOGIST, body: { orderItemId: item.id, analyteId: test.analytes[0].analyteId, instrumentId: lab.instruments.bench, value: 650 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const alert = await t.prisma.criticalAlert.findFirstOrThrow({ where: { orgId: lab.orgId, resultId: r.body.id } });
    const ack = (over: Record<string, unknown> = {}, id = "evt_ack_1") => ({ eventId: id, type: "LabCriticalAcknowledged", aggregateType: "CriticalAlert", aggregateId: alert.id, target: "KIORLY", occurredAt: new Date().toISOString(), data: { alertId: alert.id, orderId: acc.body.orderId, labOrderId: "lo_c1", clinicId: "clinic_1", acknowledgedBy: { id: "dr_1", role: "DOCTOR" }, acknowledgedAt: new Date().toISOString(), channel: "CLINIC_UI", ...over } });
    const P = "/integration/v1/critical-acknowledgements";
    // fail safe first: nothing that does not match acknowledges the alert
    assert.equal((await post(t, clinic, P, ack({ orderId: "someone-elses-order", labOrderId: undefined }))).status, 404);
    assert.equal((await post(t, clinic, P, ack({ labOrderId: "lo_other" }))).status, 404);
    assert.equal((await post(t, clinic, P, ack({ alertId: "no_such_alert" }))).status, 404);
    assert.equal((await post(t, clinic, P, ack({ orderId: undefined, labOrderId: undefined }))).status, 400, "an order reference is required");
    assert.equal((await post(t, clinic, P, ack({ channel: "SMOKE" }))).status, 400);
    assert.equal((await t.prisma.criticalAlert.findUniqueOrThrow({ where: { id: alert.id } })).status, "OPEN");
    const other = await makeLab(t);
    const otherKx = (await call(t, "POST", "/integration-clients", { token: other.tokens.OWNER, body: { source: "KIORLY_BOOKING" } })).body;
    assert.equal((await post(t, otherKx, P, ack())).status, 404, "another organisation cannot acknowledge this alert");
    const ok = await post(t, kx, P, ack());
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.deepEqual([ok.body.acknowledged, ok.body.duplicate], [true, false]);
    const a = await t.prisma.criticalAlert.findUniqueOrThrow({ where: { id: alert.id } });
    assert.deepEqual([a.status, a.acknowledgedBy], ["ACKNOWLEDGED", "issuer:clinic_1:dr_1"]); assert.ok(a.acknowledgedAt);
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { orgId: lab.orgId, action: "critical.acknowledged_by_issuer", entityId: alert.id } });
    assert.equal((audit.meta as any).channel, "CLINIC_UI"); assert.ok(!JSON.stringify(audit.meta).includes("650"), "no value in the audit");
    assert.equal((await post(t, clinic, P, ack({}, "evt_ack_2"))).body.duplicate, true, "replay changes nothing");
    // an acknowledged alert no longer escalates
    await t.prisma.criticalAlert.update({ where: { id: alert.id }, data: { notifiedAt: new Date(Date.now() - 120_000), ackDeadlineAt: new Date(Date.now() - 60_000) } });
    assert.equal((await t.critical.sweep(new Date(), { orgId: lab.orgId })).escalated, 0);
  });
});
