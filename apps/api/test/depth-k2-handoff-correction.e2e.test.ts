import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, qcPass } from "./helpers/app";

/**
 * Depth Master V3, slice K2: section 12.1 Laboratory deep acceptance test and T13 (daily workflow, exception, recovery). Real Postgres (private database).
 * One synthetic order, end to end: a home collection falls late and is reassigned (the accountable person changes, the address follows the assignment), the specimen
 * is analysed, the report is released, a correction is released after it, and every recipient ends up on the latest authorised revision. The old patient link stops
 * working at the moment the correction is released. The responsible reviewer is the signatory who validated the correction: what exists is audited and asserted;
 * what does not exist (a recipient read-receipt, a post-release review step) is recorded as a gap in the slice matrix, not simulated here.
 * Synthetic data only, mock providers, nothing leaves the test process.
 */
describe("K2 lab: delayed handoff, reassignment, corrected released report (T13, T10, 12.1)", () => {
  let t: TestApp;
  let lab: Lab;
  const T = () => lab.tokens;
  const DAY = "2027-03-16";
  const state: { hcId?: string; orderId?: string; phlebB?: { id: string; token: string }; v1?: string; v2?: string; link1?: string; link2?: string; specimenBarcode?: string; specimenId?: string } = {};
  const tokenOf = (secureLink: string) => secureLink.split("/r/")[1]!;
  const events = (type: string) => t.prisma.outboxEvent.findMany({ where: { orgId: lab.orgId, type }, orderBy: { occurredAt: "asc" } });

  before(async () => {
    t = await bootApp();
    lab = await makeLab(t);
    const b = await t.prisma.staffUser.create({ data: { orgId: lab.orgId, email: `phleb-b@${lab.slug}.test`, displayName: "Phlebotomist B", role: "PHLEBOTOMIST" } });
    state.phlebB = { id: b.id, token: await t.tokens.signDev({ staffId: b.id, amr: ["pwd", "mfa"] }) };
  });
  after(async () => { await t.close(); });

  it("1. a home visit assigned to phlebotomist A falls late: it appears once in the delayed worklist for supervisors with minutes late and the accountable person, and nowhere for A", async () => {
    const slots = (await call(t, "GET", `/home-collection/slots?date=${DAY}`, { token: T().RECEPTION })).body;
    const o = await call(t, "POST", "/orders", {
      token: T().RECEPTION,
      body: { patient: { fullName: "Late Visit Synthetic", phone: "+201000007701", sex: "F", dateOfBirth: "1991-02-03" }, testCodes: ["GLU"], collectionType: "HOME", homeCollection: { slotId: slots[1].id, address: "Synthetic street 1", geo: { lat: 30.05, lng: 31.24 } }, identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED", "PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT"], referringDoctorName: "Dr Ref", referringDoctorPhone: "+201000000222" },
    });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    state.orderId = o.body.id;
    const hc = (await call(t, "GET", `/home-collections?date=${DAY}`, { token: T().RECEPTION })).body.find((h: { orderId: string }) => h.orderId === state.orderId);
    state.hcId = hc.id;
    assert.equal((await call(t, "POST", `/home-collections/${hc.id}/assign`, { token: T().RECEPTION, body: { phlebotomistId: lab.staff.PHLEBOTOMIST.id } })).status, 201);
    assert.deepEqual((await call(t, "GET", "/home-collections?late=true", { token: T().RECEPTION })).body, [], "not late while the slot has not ended");
    await t.prisma.homeCollection.update({ where: { id: hc.id }, data: { slotStart: new Date(Date.now() - 110 * 60_000), slotEnd: new Date(Date.now() - 50 * 60_000) } });
    const late = await call(t, "GET", "/home-collections?late=true", { token: T().RECEPTION });
    assert.equal(late.status, 200);
    assert.deepEqual(late.body.map((r: { id: string }) => r.id), [hc.id]);
    assert.ok(late.body[0].minutesLate >= 50 && late.body[0].minutesLate < 70, `minutesLate ${late.body[0].minutesLate}`);
    assert.equal(late.body[0].accountableId, lab.staff.PHLEBOTOMIST.id);
    assert.equal((await call(t, "GET", "/home-collections?late=true", { token: T().PHLEBOTOMIST })).status, 403, "the field phlebotomist does not see the supervisors' worklist");
  });

  it("2. reassignment moves the accountability and the address with it: A loses the visit and the address, B gets both, both assignments are audited", async () => {
    const r = await call(t, "POST", `/home-collections/${state.hcId}/assign`, { token: T().RECEPTION, body: { phlebotomistId: state.phlebB!.id } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.phlebotomistId, state.phlebB!.id);
    const mineA = await call(t, "GET", `/home-collections/my-route?date=${DAY}`, { token: T().PHLEBOTOMIST });
    assert.deepEqual(mineA.body.map((h: { id: string }) => h.id), [], "A no longer has the visit");
    const mineB = await call(t, "GET", `/home-collections/my-route?date=${DAY}`, { token: state.phlebB!.token });
    assert.deepEqual(mineB.body.map((h: { id: string }) => h.id), [state.hcId]);
    assert.equal(mineB.body[0].addressMasked, false, "the accountable phlebotomist sees the address");
    assert.notEqual((await call(t, "POST", `/home-collections/${state.hcId}/start`, { token: T().PHLEBOTOMIST })).status, 201, "A cannot start a visit that was taken from A");
    const asA = (await call(t, "GET", `/home-collections?date=${DAY}`, { token: T().RECEPTION })).body.find((h: { id: string }) => h.id === state.hcId);
    assert.equal(asA.phlebotomistId, state.phlebB!.id);
    const audit = await t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, action: "home_collection.assign", entityId: state.hcId }, orderBy: { at: "asc" } });
    assert.deepEqual(audit.map((a) => (a.meta as { phlebotomistId: string }).phlebotomistId), [lab.staff.PHLEBOTOMIST.id, state.phlebB!.id]);
    assert.ok(audit.every((a) => a.actorId === lab.staff.RECEPTION.id));
    // still late (nobody has arrived), now accountable to B
    const late = await call(t, "GET", "/home-collections?late=true", { token: T().RECEPTION });
    assert.equal(late.body[0].accountableId, state.phlebB!.id);
  });

  it("3. B drives, arrives and confirms with the right label; the delayed worklist empties; the order is collected exactly once even when the phone replays the confirmation", async () => {
    const B = state.phlebB!.token;
    assert.equal((await call(t, "POST", `/home-collections/${state.hcId}/start`, { token: B })).status, 201);
    assert.equal((await call(t, "POST", `/home-collections/${state.hcId}/arrive`, { token: B, body: { geostamp: { lat: 30.05, lng: 31.24 } } })).status, 201);
    assert.deepEqual((await call(t, "GET", "/home-collections?late=true", { token: T().RECEPTION })).body, [], "an arrived visit is no longer a delayed handoff");
    const detail = (await call(t, "GET", `/home-collections?date=${DAY}`, { token: T().RECEPTION })).body.find((h: { id: string }) => h.id === state.hcId);
    const spec = detail.order.specimens[0];
    state.specimenId = spec.id; state.specimenBarcode = spec.barcode;
    const photo = await call(t, "POST", `/home-collections/${state.hcId}/label-photo`, { token: B, body: { imageBase64: Buffer.from("synthetic-label").toString("base64"), contentType: "image/jpeg" } });
    const body = { scannedBarcodes: [spec.barcode], identifiersChecked: ["phone", "dateOfBirth"], labelPhotoKey: photo.body.labelPhotoKey, temperatureC: 24 };
    const ok = await call(t, "POST", `/home-collections/${state.hcId}/confirm`, { token: B, headers: { "idempotency-key": "k2-confirm-1" }, body });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const replay = await call(t, "POST", `/home-collections/${state.hcId}/confirm`, { token: B, headers: { "idempotency-key": "k2-confirm-1" }, body });
    assert.equal(replay.status, 201);
    assert.equal(await t.prisma.custodyEvent.count({ where: { specimenId: spec.id, type: "COLLECTED" } }), 1);
    const chain = await call(t, "GET", `/specimens/${spec.id}/custody`, { token: T().TECHNOLOGIST });
    assert.equal(chain.body.find((c: { type: string }) => c.type === "COLLECTED").actorId, state.phlebB!.id, "custody names B, not A");
  });

  it("4. the specimen is analysed and released: the patient link and the clinic import both get version 1", async () => {
    for (const action of ["receive", "process"]) assert.equal((await call(t, "POST", `/specimens/${state.specimenId}/${action}`, { token: T().TECHNOLOGIST, body: { scannedBarcode: state.specimenBarcode } })).status, 201, action);
    await qcPass(t, lab, lab.instruments.bench, Object.keys(NORMAL));
    await enterAndTechValidate(t, lab, state.orderId!, { ...NORMAL, GLU: 140 });
    assert.equal((await call(t, "POST", `/orders/${state.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const signed = await call(t, "POST", `/orders/${state.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    state.v1 = signed.body.id;
    const rel = await call(t, "POST", `/reports/${state.v1}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    state.link1 = tokenOf(rel.body.secureLink);
    const info = await call(t, "GET", `/public/reports/${state.link1}`);
    assert.deepEqual([info.status, info.body.reportVersion], [200, 1]);
    assert.equal((await events("LabResultReleased")).length, 1);
  });

  it("5. a transcription error is found: RECEPTION cannot correct; the technologist corrects, a second person enters, the signatory validates and signs version 2; until it is released nobody outside sees it and version 1 cannot be re-released", async () => {
    const released = (await call(t, "GET", `/orders/${state.orderId}/results`, { token: T().TECHNOLOGIST })).body.find((r: { status: string; valueNumeric?: number; value?: number }) => r.status === "RELEASED" && Number(r.valueNumeric ?? r.value) === 140);
    assert.ok(released, "the released glucose result");
    assert.equal((await call(t, "POST", `/results/${released.id}/correct`, { token: T().RECEPTION, body: { value: 104, reason: "transcription error" } })).status, 403);
    const c = await call(t, "POST", `/results/${released.id}/correct`, { token: T().TECHNOLOGIST, body: { value: 104, reason: "transcription error in entry" } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal((await call(t, "POST", `/results/${c.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 104 } })).status, 201);
    assert.equal((await call(t, "POST", `/results/${c.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} })).status, 201);
    assert.equal((await call(t, "POST", `/results/${c.body.id}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const v2 = await call(t, "POST", `/orders/${state.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(v2.status, 201, JSON.stringify(v2.body));
    state.v2 = v2.body.id;
    assert.equal(v2.body.supersedesId, state.v1);
    const stale = await call(t, "POST", `/reports/${state.v1}/release`, { token: T().RECEPTION, body: { channels: ["PRINTED"] } });
    assert.equal(stale.status, 409); assert.equal(stale.body.code, "REPORT_SUPERSEDED");
    // not released yet: the patient link still answers version 1 (the only authorised revision a recipient may see) and no correction event exists
    assert.equal((await call(t, "GET", `/public/reports/${state.link1}`)).body.reportVersion, 1);
    assert.equal((await events("LabReportCorrected")).length, 0);
  });

  it("6. version 2 is released: the old patient link stops working at once, the new link serves version 2, the clinic gets one correction notice and one version-2 release, a repeated release changes nothing", async () => {
    const rel = await call(t, "POST", `/reports/${state.v2}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    state.link2 = tokenOf(rel.body.secureLink);
    const old = await call(t, "GET", `/public/reports/${state.link1}`);
    assert.equal(old.status, 404); assert.equal(old.body.code, "LINK_INVALID", "the superseded revision is no longer reachable by link");
    const fresh = await call(t, "GET", `/public/reports/${state.link2}`);
    assert.deepEqual([fresh.status, fresh.body.reportVersion], [200, 2]);
    // public verification of the printed or QR copy of version 1 says it was superseded and names the latest version
    const ref1 = (await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: state.v1! } })).ref;
    const v1 = await call(t, "GET", `/public/verify/ref/${ref1}`);
    assert.deepEqual([v1.body.status, v1.body.superseded, v1.body.latestVersion], ["SUPERSEDED", true, 2]);
    const ref2 = (await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: state.v2! } })).ref;
    assert.equal((await call(t, "GET", `/public/verify/ref/${ref2}`)).body.status, "VALID");
    // events: one correction notice carrying ids only, release events for versions 1 and 2
    const corr = await events("LabReportCorrected");
    assert.equal(corr.length, 1);
    assert.deepEqual([(corr[0]!.payload as { data: { reportId: string; reportVersion: number } }).data.reportId, (corr[0]!.payload as { data: { reportVersion: number } }).data.reportVersion], [state.v2, 2]);
    // The envelope carries occurredAt and ids, whose digits can contain "104"/"140" by chance. Check the
    // name as text and the result values as numbers, not substrings of the whole JSON.
    assert.ok(!/Late Visit|fullName/.test(JSON.stringify(corr[0]!.payload)), "no name in the event");
    const nums: number[] = [];
    const walk = (v: unknown): void => { if (typeof v === "number") nums.push(v); else if (v && typeof v === "object") for (const x of Object.values(v as Record<string, unknown>)) walk(x); };
    walk((corr[0]!.payload as { data: unknown }).data);
    assert.ok(!nums.includes(104) && !nums.includes(140), "no result value in the event");
    assert.deepEqual((await events("LabResultReleased")).map((e) => (e.payload as { data: { reportVersion: number } }).data.reportVersion), [1, 2]);
    await call(t, "POST", `/reports/${state.v2}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT"] } });
    assert.equal((await events("LabReportCorrected")).length, 1, "a repeated release sends no second correction notice");
    assert.equal(await t.prisma.releaseRecord.count({ where: { orgId: lab.orgId, reportVersionId: state.v2!, channel: "PATIENT_LINK_OTP" } }), 1);
    const dropped = await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "report.links_superseded", entityId: state.v2! } });
    assert.equal((dropped!.meta as { links: number }).links, 1);
  });

  it("7. who did what is on record: the correction names the technologist and the responsible reviewer, the original value is kept, the amendment list shows both revisions", async () => {
    const am = await call(t, "GET", `/orders/${state.orderId}/amendments`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(am.status, 200);
    assert.deepEqual(am.body.versions.map((v: { version: number }) => v.version), [1, 2]);
    assert.equal(am.body.corrections.length, 1, JSON.stringify(am.body));
    const [c0] = am.body.corrections;
    assert.deepEqual([c0.from.value, c0.to.value, c0.correctedBy, c0.reason], [140, 104, lab.staff.TECHNOLOGIST.id, "transcription error in entry"]);
    assert.equal(c0.from.releasedReportVersionId, state.v1); assert.equal(c0.to.releasedReportVersionId, state.v2);
    const results = await t.prisma.result.findMany({ where: { orgId: lab.orgId, orderItem: { orderId: state.orderId } } });
    const original = results.find((r) => r.supersedesResultId === null && Number(r.valueNumeric) === 140);
    const corrected = results.find((r) => r.supersedesResultId === original?.id);
    assert.ok(original && corrected, "both revisions exist, nothing was overwritten");
    assert.equal(corrected!.medicalValidatedBy, lab.staff.AUTHORIZED_SIGNATORY.id, "the responsible reviewer is the signatory who validated the correction");
    const rv2 = await t.prisma.reportVersion.findUniqueOrThrow({ where: { id: state.v2! } });
    assert.equal(rv2.signedBy, lab.staff.AUTHORIZED_SIGNATORY.id);
    assert.equal(rv2.correctionReason, "transcription error in entry");
    const signAudit = await t.prisma.auditLog.findFirstOrThrow({ where: { orgId: lab.orgId, action: "report.sign", entityId: state.v2! } });
    assert.equal(signAudit.actorId, lab.staff.AUTHORIZED_SIGNATORY.id);
    assert.equal((signAudit.meta as { corrected: boolean }).corrected, true);
    const releases = await t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, action: "report.release" } });
    assert.ok(releases.some((a) => (a.meta as { version: number }).version === 2 && a.actorId === lab.staff.RECEPTION.id), "who released version 2 is on record");
  });

  it("8. each party sees only its scope: another lab cannot read this order or report; the field phlebotomist cannot read results or release", async () => {
    const other = await makeLab(t);
    assert.equal((await call(t, "GET", `/orders/${state.orderId}`, { token: other.tokens.RECEPTION })).status, 404);
    const foreign = await call(t, "GET", `/orders/${state.orderId}/amendments`, { token: other.tokens.AUTHORIZED_SIGNATORY });
    assert.ok(foreign.status === 404 || (foreign.body.corrections ?? []).length === 0, `foreign amendments ${foreign.status}`);
    assert.notEqual((await call(t, "GET", `/reports/${state.v2}/pdf`, { token: other.tokens.AUTHORIZED_SIGNATORY })).status, 200);
    assert.equal((await call(t, "POST", `/reports/${state.v2}/release`, { token: other.tokens.RECEPTION, body: { channels: ["PRINTED"] } })).status, 404);
    assert.equal((await call(t, "GET", `/orders/${state.orderId}/results`, { token: state.phlebB!.token })).status, 403);
    assert.equal((await call(t, "POST", `/reports/${state.v2}/release`, { token: state.phlebB!.token, body: { channels: ["PRINTED"] } })).status, 403);
  });
});
