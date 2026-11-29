import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Lab, type TestApp, bootApp, call, makeLab, releaseOrder, toProcessing } from "./helpers/app";
import { post } from "./helpers/hmac";

/** Lab-side intake of electronic lab orders (contracts 1.17.0): verify, dedupe, immutable versions, distinct source, cancel, supersede, duplicate detection, no automatic chargeable test. */
describe("electronic lab orders: intake and acceptance", () => {
  let t: TestApp, lab: Lab, clinic: { key: string; secret: string }, kx: { key: string; secret: string };
  before(async () => {
    t = await bootApp(); lab = await makeLab(t);
    clinic = (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    kx = (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIOREX_BOOKING" } })).body;
  });
  after(async () => { await t.close(); });
  const PATH = "/integration/v1/lab-order-events";
  const prescriber = { id: "dr_1", name: "Dr Issuer Synthetic", licenceNo: "SYN-LIC-1", licenceVerified: true, profession: "PHYSICIAN", specialty: "Internal medicine" };
  const issued = (id: string, version: number, over: Record<string, unknown> = {}, tests: unknown[] = [{ code: "GLU", nameEn: "Fasting glucose" }, { code: "CBC", nameEn: "Complete blood count" }]) => ({
    eventId: `evt_${randomUUID()}`, type: "LabOrderIssued", aggregateType: "LabOrderDocument", aggregateId: id, target: "KIOREX", occurredAt: new Date().toISOString(),
    data: { labOrderId: version === 1 ? id : `${id}:v${version}`, issuerKind: "KIORLY_CLINIC", encounterId: "enc_1", clinicId: "clinic_1", patientRef: `sub_${id}`, version, priority: "ROUTINE", collectionType: "LAB_VISIT", tests, issuedAt: new Date(Date.now() - 60_000).toISOString(), digestSha256: ("d" + version).repeat(32).slice(0, 64), trustLevel: "PLATFORM_ATTESTED", prescriber, consentToken: "ct_synthetic_001", ...over },
  });
  const send = (e: unknown, c = clinic) => post(t, c, PATH, e);
  const get = (id: string) => call(t, "GET", `/electronic-orders/${id}`, { token: lab.tokens.RECEPTION });
  const patient = { fullName: "Electronic Synthetic", dateOfBirth: "1985-02-02", sex: "M" as const, phone: "+201000001101" };

  it("a verified order is stored as AVAILABLE with honest trust wording; replays are idempotent; a changed version is refused; the contract is enforced; unsigned clients are refused", async () => {
    const e = issued("lo_a1", 1);
    const r = await send(e);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual([r.body.duplicate, r.body.status], [false, "AVAILABLE"]);
    assert.equal((await send(e)).body.duplicate, true, "same event id");
    assert.equal((await send({ ...issued("lo_a1", 1), eventId: "evt_other" })).body.duplicate, true, "same version and same digest, new event id");
    const changed = await send({ ...issued("lo_a1", 1, { digestSha256: "e".repeat(64) }), eventId: "evt_changed" });
    assert.equal(changed.status, 409); assert.equal(changed.body.code, "DIGEST_CONFLICT");
    const row = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_a1" } });
    await assert.rejects(t.prisma.electronicLabOrder.update({ where: { id: row.id }, data: { tests: [] } }), /immutable/);
    await assert.rejects(t.prisma.electronicLabOrder.delete({ where: { id: row.id } }), /never deleted/);
    const v = await get(row.id);
    assert.equal(v.body.status, "AVAILABLE"); assert.match(v.body.trustLabel, /not a legally recognised signature/); assert.equal(v.body.source, "ELECTRONIC_LAB_ORDER");
    assert.ok(!JSON.stringify(v.body).includes("ct_synthetic"), "the consent token is not kept or shown");
    assert.equal((await send({ ...issued("lo_bad", 1), data: { labOrderId: "lo_bad" } })).status, 400, "contract violation");
    assert.equal((await post(t, clinic, PATH, issued("lo_x", 1), { secret: "wrong" })).status, 401);
    const pharm = (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIORLY_NURSE" } })).body;
    assert.equal((await send(issued("lo_y", 1), pharm)).status, 404, "only the clinic and Kiorex issue orders");
    assert.equal((await send({ ...issued("lo_kx", 1, { issuerKind: "EXTERNAL_DOCTOR" }), eventId: "evt_kx1" }, kx)).body.status, "AVAILABLE");
  });

  it("fail closed: an unverified prescriber, a future issue time and an expired order are never usable", async () => {
    const un = await send(issued("lo_u1", 1, { prescriber: { ...prescriber, licenceVerified: false } }));
    assert.deepEqual([un.body.status, un.body.rejectReason], ["REJECTED", "PRESCRIBER_NOT_VERIFIED"]);
    const noP = await send(issued("lo_u2", 1, { prescriber: undefined }));
    assert.equal(noP.body.status, "REJECTED");
    assert.equal((await send(issued("lo_u3", 1, { issuedAt: new Date(Date.now() + 3_600_000).toISOString() }))).body.rejectReason, "ISSUED_IN_FUTURE");
    assert.equal((await send(issued("lo_u4", 1, { validUntil: new Date(Date.now() - 1000).toISOString() }))).body.status, "EXPIRED");
    const rej = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_u1" } });
    const a = await call(t, "POST", `/electronic-orders/${rej.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient, identifiersChecked: ["dateOfBirth", "phone"] } });
    assert.equal(a.status, 409); assert.equal(a.body.code, "ELECTRONIC_ORDER_NOT_AVAILABLE");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "electronic_order.rejected", entityId: rej.id } }));
  });

  it("accept: a distinct order source, two identifiers, only the ordered tests, the issuer is the referring doctor, the patient reference is kept; nothing starts before acceptance; released result fulfils the order", async () => {
    const before = await t.prisma.labOrder.count({ where: { orgId: lab.orgId } });
    await send(issued("lo_b1", 1, { patientRef: "sub_b1" }));
    assert.equal(await t.prisma.labOrder.count({ where: { orgId: lab.orgId } }), before, "intake creates no lab order");
    const eo = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_b1" } });
    assert.equal((await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient, identifiersChecked: ["phone"] } })).status, 400, "two identifiers");
    assert.equal((await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: lab.tokens.PHLEBOTOMIST, body: { patient, identifiersChecked: ["dateOfBirth", "phone"] } })).status, 403);
    const acc = await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient, identifiersChecked: ["dateOfBirth", "phone"] } });
    assert.equal(acc.status, 201, JSON.stringify(acc.body));
    const o = (await call(t, "GET", `/orders/${acc.body.orderId}`, { token: lab.tokens.RECEPTION })).body;
    assert.equal(o.source, "ELECTRONIC_LAB_ORDER"); assert.equal(o.items.length, 2); assert.equal(o.referringDoctorName, "Dr Issuer Synthetic"); assert.equal(o.referringDoctorRef, "SYN-LIC-1");
    assert.equal((await t.prisma.patientRef.findFirstOrThrow({ where: { id: o.patientId } })).externalId, "sub_b1");
    assert.equal((await get(eo.id)).body.status, "ACCEPTED");
    assert.equal((await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient, identifiersChecked: ["dateOfBirth", "phone"] } })).body.code, "ELECTRONIC_ORDER_NOT_AVAILABLE");
    // the order is not a marketplace booking: no commission-relevant events, no acquisition block
    assert.equal(o.acquisitionOrigin, null);
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, type: "LabOrderCreated", aggregateId: acc.body.orderId } }), 0, "not an external-source order event");
    // unknown tests must be mapped by a person, never guessed
    await send(issued("lo_b2", 1, { patientRef: "sub_b2" }, [{ code: "ZZZ", nameEn: "Unknown test" }, { code: "GLU", nameEn: "Fasting glucose" }]));
    const e2 = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_b2" } });
    const um = await call(t, "POST", `/electronic-orders/${e2.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient, identifiersChecked: ["dateOfBirth", "phone"] } });
    assert.equal(um.status, 422); assert.deepEqual(um.body.unmatched, ["ZZZ"]);
    const mapped = await call(t, "POST", `/electronic-orders/${e2.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient, identifiersChecked: ["dateOfBirth", "phone"], testMap: { ZZZ: "TSH" } } });
    assert.equal(mapped.status, 201, JSON.stringify(mapped.body));
    // fulfilment
    await releaseOrder(t, lab, { orderId: acc.body.orderId, order: o, specimens: o.specimens.map((s: any) => ({ id: s.id, barcode: s.barcode })) }, { channels: ["PRINTED"] });
    assert.equal((await get(eo.id)).body.status, "FULFILLED", "a released report fulfils the issuer's order");
    void toProcessing;
  });

  it("reflex: tests beyond the electronic order are refused until a different signatory approves an authorisation that says the patient was told about the charge", async () => {
    await send(issued("lo_r1", 1, { patientRef: "sub_r1" }, [{ code: "GLU", nameEn: "Fasting glucose" }]));
    const eo = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_r1" } });
    const acc = await call(t, "POST", `/electronic-orders/${eo.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient: { ...patient, phone: "+201000001102" }, identifiersChecked: ["dateOfBirth", "phone"] } });
    const oid = acc.body.orderId;
    const direct = await call(t, "POST", `/orders/${oid}/tests`, { token: lab.tokens.BRANCH_MANAGER, body: { testCodes: ["TSH"] } });
    assert.equal(direct.status, 409); assert.equal(direct.body.code, "REFLEX_NEEDS_AUTHORISATION");
    const reqB = (b: object) => call(t, "POST", `/orders/${oid}/reflex-authorisations`, { token: lab.tokens.SUPERVISOR, body: { testCode: "TSH", reason: "TSH reflex for an abnormal glucose, per lab protocol", patientInformedOfCharge: true, ...b } });
    assert.equal((await reqB({ patientInformedOfCharge: false })).status, 400);
    const rq = await reqB({}); assert.equal(rq.status, 201, JSON.stringify(rq.body));
    assert.equal((await call(t, "POST", `/reflex-authorisations/${rq.body.id}/approve`, { token: lab.tokens.TECHNOLOGIST })).status, 403);
    const ok = await call(t, "POST", `/reflex-authorisations/${rq.body.id}/approve`, { token: lab.tokens.AUTHORIZED_SIGNATORY });
    assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.status, "USED");
    assert.equal((await call(t, "GET", `/orders/${oid}`, { token: lab.tokens.RECEPTION })).body.items.length, 2);
    // an authorisation covers exactly one test
    const rq2 = await reqB({ testCode: "CBC" });
    await call(t, "POST", `/reflex-authorisations/${rq2.body.id}/reject`, { token: lab.tokens.AUTHORIZED_SIGNATORY });
    assert.equal((await call(t, "POST", `/orders/${oid}/tests`, { token: lab.tokens.BRANCH_MANAGER, body: { testCodes: ["CBC"] } })).body.code, "REFLEX_NEEDS_AUTHORISATION");
    // requester cannot approve their own (database check as well)
    const rq3 = await call(t, "POST", `/orders/${oid}/reflex-authorisations`, { token: lab.tokens.LAB_DIRECTOR, body: { testCode: "LFT", reason: "reflex requested by the signatory herself", patientInformedOfCharge: true } });
    assert.equal((await call(t, "POST", `/reflex-authorisations/${rq3.body.id}/approve`, { token: lab.tokens.LAB_DIRECTOR })).body.code, "SECOND_PERSON_REQUIRED");
    // walk-in orders are unaffected by the reflex rule
    const walk = await call(t, "POST", "/orders", { token: lab.tokens.RECEPTION, body: { patient: { ...patient, phone: "+201000001103" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } });
    assert.equal((await call(t, "POST", `/orders/${walk.body.id}/tests`, { token: lab.tokens.BRANCH_MANAGER, body: { testCodes: ["TSH"] } })).status, 201);
  });

  it("cancel: closes an available order; stops tests not yet started on an accepted one and keeps started work; out-of-order events are applied when the order arrives", async () => {
    await send(issued("lo_c1", 1, { patientRef: "sub_c1" }));
    const c1 = await send({ eventId: "evt_cancel_c1", type: "LabOrderCancelled", aggregateType: "LabOrderDocument", aggregateId: "lo_c1", target: "KIOREX", occurredAt: new Date().toISOString(), data: { labOrderId: "lo_c1", clinicId: "clinic_1", patientRef: "sub_c1", version: 1, reasonCode: "ISSUED_IN_ERROR", cancelledAt: new Date().toISOString() } });
    assert.equal(c1.status, 200, JSON.stringify(c1.body));
    const e1 = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_c1" } });
    assert.deepEqual([e1.status, e1.cancelReasonCode], ["CANCELLED", "ISSUED_IN_ERROR"]);
    // accepted, one test started: the other is stopped
    await send(issued("lo_c2", 1, { patientRef: "sub_c2" }, [{ code: "GLU", nameEn: "g" }, { code: "TSH", nameEn: "t" }]));
    const e2 = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_c2" } });
    const acc = await call(t, "POST", `/electronic-orders/${e2.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient: { ...patient, phone: "+201000001104" }, identifiersChecked: ["dateOfBirth", "phone"] } });
    const ord = (await call(t, "GET", `/orders/${acc.body.orderId}`, { token: lab.tokens.RECEPTION })).body;
    const glu = ord.items.find((i: any) => i.test.code === "GLU");
    await t.prisma.orderItem.update({ where: { id: glu.id }, data: { status: "IN_PROGRESS" } });
    await send({ eventId: "evt_cancel_c2", type: "LabOrderCancelled", aggregateType: "LabOrderDocument", aggregateId: "lo_c2", target: "KIOREX", occurredAt: new Date().toISOString(), data: { labOrderId: "lo_c2", clinicId: "clinic_1", patientRef: "sub_c2", version: 1, reasonCode: "CLINICAL_CHANGE", cancelledAt: new Date().toISOString() } });
    const items = await t.prisma.orderItem.findMany({ where: { orderId: acc.body.orderId }, include: { test: true } });
    assert.equal(items.find((i) => i.test.code === "TSH")!.status, "CANCELLED"); assert.equal(items.find((i) => i.test.code === "GLU")!.status, "IN_PROGRESS", "started work is kept");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "electronic_order.cancel_applied", entityId: acc.body.orderId } }));
    // cancel arrives BEFORE the order
    await send({ eventId: "evt_cancel_c3", type: "LabOrderCancelled", aggregateType: "LabOrderDocument", aggregateId: "lo_c3", target: "KIOREX", occurredAt: new Date().toISOString(), data: { labOrderId: "lo_c3", clinicId: "clinic_1", patientRef: "sub_c3", version: 1, reasonCode: "DUPLICATE", cancelledAt: new Date().toISOString() } });
    assert.equal((await send(issued("lo_c3", 1, { patientRef: "sub_c3" }))).body.status, "CANCELLED", "late order is closed on arrival");
  });

  it("supersede: version 2 replaces version 1; an out-of-order older version is closed; the amendment diff is shown and applied only to tests not started; added tests are never created automatically", async () => {
    await send(issued("lo_s1", 1, { patientRef: "sub_s1" }, [{ code: "GLU", nameEn: "g" }, { code: "TSH", nameEn: "t" }]));
    const v1 = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_s1" } });
    const acc = await call(t, "POST", `/electronic-orders/${v1.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient: { ...patient, phone: "+201000001105" }, identifiersChecked: ["dateOfBirth", "phone"] } });
    const v2 = await send(issued("lo_s1", 2, { patientRef: "sub_s1" }, [{ code: "GLU", nameEn: "g" }, { code: "CBC", nameEn: "c" }]));
    assert.equal(v2.body.status, "AVAILABLE");
    const old = await get(v1.id);
    assert.deepEqual([old.body.status, old.body.supersededByVersion], ["SUPERSEDED", 2]);
    assert.deepEqual([old.body.amendment.added, old.body.amendment.removed], [["CBC"], ["TSH"]]);
    assert.equal((await send({ eventId: "evt_sup_s1", type: "LabOrderSuperseded", aggregateType: "LabOrderDocument", aggregateId: "lo_s1", target: "KIOREX", occurredAt: new Date().toISOString(), data: { labOrderId: "lo_s1", supersededBy: "lo_s1:v2", clinicId: "clinic_1", patientRef: "sub_s1", version: 1, supersededByVersion: 2, reasonCode: "TESTS_ADDED", supersededAt: new Date().toISOString() } })).status, 200);
    const ap = await call(t, "POST", `/electronic-orders/${v1.id}/apply-amendment`, { token: lab.tokens.BRANCH_MANAGER });
    assert.equal(ap.status, 201, JSON.stringify(ap.body)); assert.equal(ap.body.removed, 1); assert.deepEqual(ap.body.addedNeedAuthorisation, ["CBC"]);
    const items = await t.prisma.orderItem.findMany({ where: { orderId: acc.body.orderId, status: { not: "CANCELLED" } }, include: { test: true } });
    assert.deepEqual(items.map((i) => i.test.code), ["GLU"], "CBC was NOT added automatically");
    assert.equal((await get(old.body.supersededByVersion && (await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_s1:v2" } })).id)).body.status, "ACCEPTED");
    // an older version arriving after a newer one is closed at once
    await send(issued("lo_s2", 2, { patientRef: "sub_s2" }));
    assert.equal((await send(issued("lo_s2", 1, { patientRef: "sub_s2" }))).body.status, "SUPERSEDED");
  });

  it("duplicate detection: the same patient and the same tests in another order within a day is flagged and needs an explicit confirmation", async () => {
    await send(issued("lo_d1", 1, { patientRef: "sub_dup" }, [{ code: "KFT", nameEn: "k" }]));
    const second = await send(issued("lo_d2", 1, { patientRef: "sub_dup" }, [{ code: "KFT", nameEn: "k" }]));
    assert.equal(second.body.possibleDuplicate, true);
    const e = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId, labOrderId: "lo_d2" } });
    const a = await call(t, "POST", `/electronic-orders/${e.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient: { ...patient, phone: "+201000001106" }, identifiersChecked: ["dateOfBirth", "phone"] } });
    assert.equal(a.status, 409); assert.equal(a.body.code, "POSSIBLE_DUPLICATE_ORDER");
    assert.equal((await call(t, "POST", `/electronic-orders/${e.id}/accept`, { token: lab.tokens.RECEPTION, body: { patient: { ...patient, phone: "+201000001106" }, identifiersChecked: ["dateOfBirth", "phone"], confirmNotDuplicate: true } })).status, 201);
    // a different patient with the same tests is not a duplicate
    assert.equal((await send(issued("lo_d3", 1, { patientRef: "sub_other" }, [{ code: "KFT", nameEn: "k" }]))).body.possibleDuplicate, false);
  });

  it("tenant isolation and standalone: another organisation never sees the order; a standalone lab accepts no integration events", async () => {
    const other = await makeLab(t);
    assert.equal((await call(t, "GET", "/electronic-orders", { token: other.tokens.RECEPTION })).body.length, 0);
    const eo = await t.prisma.electronicLabOrder.findFirstOrThrow({ where: { orgId: lab.orgId } });
    assert.equal((await call(t, "GET", `/electronic-orders/${eo.id}`, { token: other.tokens.RECEPTION })).status, 404);
    await t.prisma.tenant.update({ where: { id: lab.orgId }, data: { integrationMode: "STANDALONE" } });
    assert.equal((await send(issued("lo_sa", 1))).status, 403);
    await t.prisma.tenant.update({ where: { id: lab.orgId }, data: { integrationMode: "INTEGRATED" } });
  });
});
