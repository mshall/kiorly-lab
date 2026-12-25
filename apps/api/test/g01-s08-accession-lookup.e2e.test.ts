import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, PATIENT, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";

const FUTURE = new Date(Date.now() + 400 * 86_400_000);
/**
 * G01 S08 rows: authorised reprints with reasons, lookup by a permitted accession (location, handlers, timestamps, delay reason, label prints, versions, signatory,
 * delivery status), turnaround clocks, missing handoff, late referral. Real Postgres (private database), synthetic data only, mock providers.
 */
describe("G01 S08 accession lookup, authorised reprint, delay reasons", () => {
  let t: TestApp, lab: Lab, other: Lab;
  const T = () => lab.tokens;
  const acc = async (specimenId: string) => (await t.prisma.specimen.findUniqueOrThrow({ where: { id: specimenId } })).accessionNumber;
  const lookup = (token: string, a: string) => call(t, "GET", `/specimens/lookup/${encodeURIComponent(a)}`, { token });

  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => { await t.close(); });

  it("reprint: the first print is free, a repeat print is refused, a reprint needs an authorised role and a closed reason, and every print is on the lookup", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    const s = f.specimens[0]!;
    assert.equal((await call(t, "POST", `/specimens/${s.id}/label/print`, { token: T().RECEPTION, body: {} })).status, 201);
    const again = await call(t, "POST", `/specimens/${s.id}/label/print`, { token: T().RECEPTION, body: {} });
    assert.equal(again.status, 409); assert.equal(again.body.code, "REPRINT_REQUIRES_AUTHORISATION");
    assert.equal((await call(t, "POST", `/specimens/${s.id}/label/reprint`, { token: T().RECEPTION, body: { reason: "LABEL_DAMAGED" } })).status, 403, "reception holds specimens.label, not specimens.exception");
    assert.equal((await call(t, "POST", `/specimens/${s.id}/label/reprint`, { token: T().SUPERVISOR, body: {} })).status, 400, "a reason is required");
    assert.equal((await call(t, "POST", `/specimens/${s.id}/label/reprint`, { token: T().SUPERVISOR, body: { reason: "BECAUSE" } })).status, 400, "the reason is a closed code");
    const ok = await call(t, "POST", `/specimens/${s.id}/label/reprint`, { token: T().SUPERVISOR, body: { reason: "LABEL_DAMAGED" } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await t.prisma.specimen.findUniqueOrThrow({ where: { id: s.id } })).labelsPrinted, 2);
    const view = await lookup(T().RECEPTION, await acc(s.id));
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.deepEqual(view.body.labelPrints.map((p: { kind: string }) => p.kind), ["PRINT", "REPRINT"]);
    const re = view.body.labelPrints[1];
    assert.deepEqual([re.reason, re.authorisedBy, re.actorId], ["LABEL_DAMAGED", lab.staff.SUPERVISOR.id, lab.staff.SUPERVISOR.id]);
    assert.equal(JSON.stringify(view.body).includes(PATIENT.fullName), false, "no patient name in the lookup");
    // reprint before any print is refused (nothing to reprint)
    const g = await makeOrder(t, lab, ["GLU"]);
    assert.equal((await call(t, "POST", `/specimens/${g.specimens[0]!.id}/label/reprint`, { token: T().SUPERVISOR, body: { reason: "LABEL_DAMAGED" } })).body.code, "NOT_PRINTED_YET");
  });

  it("lookup is scoped: another organisation and an unknown accession get the same 404", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    const a = await acc(f.specimens[0]!.id);
    assert.equal((await lookup(T().RECEPTION, a)).status, 200);
    const cross = await lookup(other.tokens.RECEPTION, a);
    const none = await lookup(T().RECEPTION, "NO-SUCH-ACCESSION");
    assert.deepEqual([cross.status, none.status, cross.body.code], [404, 404, none.body.code]);
    assert.equal((await call(t, "GET", `/specimens/lookup/${a}`)).status, 401);
  });

  it("missing handoff: a specimen sent on and never received shows where it is, who handled it, and a recorded delay reason until it is received", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    const s = f.specimens[0]!;
    await call(t, "POST", `/specimens/${s.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: s.barcode, location: "Collection room" } });
    const tr = await call(t, "POST", `/specimens/${s.id}/transport`, { token: T().PHLEBOTOMIST, body: { location: "Courier bag 7", temperatureC: 5 } });
    assert.equal(tr.status, 201, JSON.stringify(tr.body));
    const a = await acc(s.id);
    const v = (await lookup(T().SUPERVISOR, a)).body;
    assert.equal(v.specimen.status, "IN_TRANSIT");
    assert.equal(v.currentLocation.location, "Courier bag 7");
    assert.deepEqual(v.delayReasons.map((d: { code: string }) => d.code), ["TRANSPORT_NOT_RECEIVED"]);
    assert.ok(v.delayReasons[0].since, "the reason carries the time transport started");
    assert.ok(!v.timeline.some((e: { type: string }) => e.type === "RECEIVED"), "no receipt on record: the handoff is missing");
    assert.deepEqual(v.handlers.map((h: { staffId: string }) => h.staffId).sort(), [lab.staff.PHLEBOTOMIST.id, lab.staff.RECEPTION.id].sort());
    // a wrong label scan at receipt is blocked and recorded; the lookup reports it
    const bad = await call(t, "POST", `/specimens/${s.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: "WRONG-LABEL-1" } });
    assert.ok(bad.status >= 400, "wrong label cannot be received");
    const blocked = (await lookup(T().SUPERVISOR, a)).body.delayReasons.map((d: { code: string }) => d.code);
    assert.ok(blocked.includes("LABEL_MISMATCH_BLOCKED") && blocked.includes("TRANSPORT_NOT_RECEIVED"), JSON.stringify(blocked));
    assert.equal((await call(t, "POST", `/specimens/${s.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: s.barcode } })).status, 201);
    const done = (await lookup(T().SUPERVISOR, a)).body;
    assert.deepEqual(done.delayReasons, [], "received with the right label: nothing is delayed any more");
    assert.deepEqual(done.timeline.map((e: { type: string }) => e.type).slice(-3), ["TRANSPORT_STARTED", "LABEL_MISMATCH_BLOCKED", "RECEIVED"]);
  });

  it("manifest: a tube missing on receipt and a courier DELAYED event both appear as recorded delay reasons", async () => {
    const mk = async () => { const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f); return f.specimens[0]!; };
    const [a, b] = [await mk(), await mk()];
    const branch = await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "G01 branch", code: "GB" } });
    const m = await call(t, "POST", "/manifests", { token: T().TECHNOLOGIST, body: { kind: "INTER_BRANCH", toLabId: branch.id, specimenIds: [a.id, b.id] } });
    assert.equal(m.status, 201, JSON.stringify(m.body));
    const disp = await call(t, "POST", `/manifests/${m.body.id}/dispatch`, { token: T().TECHNOLOGIST, body: { courierName: "Synthetic Courier" } });
    assert.equal(disp.status, 201, JSON.stringify(disp.body));
    const ev = await call(t, "POST", `/manifests/${m.body.id}/events`, { token: T().TECHNOLOGIST, body: { status: "DELAYED", location: "Ring Road", note: "traffic" } });
    assert.equal(ev.status, 201, JSON.stringify(ev.body));
    const mid = (await lookup(T().SUPERVISOR, await acc(a.id))).body;
    assert.ok(mid.delayReasons.some((d: { code: string }) => d.code === "COURIER_DELAYED"), JSON.stringify(mid.delayReasons));
    assert.equal(mid.currentLocation.kind, "IN_TRANSIT");
    const rc = await call(t, "POST", `/manifests/${m.body.id}/receive`, { token: T().TECHNOLOGIST, body: { barcodes: [a.barcode] } });
    assert.equal(rc.status, 201, JSON.stringify(rc.body));
    const miss = (await lookup(T().SUPERVISOR, await acc(b.id))).body;
    assert.ok(miss.delayReasons.some((d: { code: string }) => d.code === "MANIFEST_ITEM_MISSING"), JSON.stringify(miss.delayReasons));
    const got = (await lookup(T().SUPERVISOR, await acc(a.id))).body;
    assert.ok(!got.delayReasons.some((d: { code: string }) => d.code === "MANIFEST_ITEM_MISSING"));
  });

  it("turnaround clock: the catalogue target drives the state; no target means NO_TARGET, never a default", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    const s = f.specimens[0]!;
    const a = await acc(s.id);
    const glu = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: lab.orgId, code: "GLU" } });
    await t.prisma.testDefinition.update({ where: { id: glu.id }, data: { tatMinutes: null } });
    assert.equal((await lookup(T().SUPERVISOR, a)).body.turnaround[0].state, "NO_TARGET");
    await t.prisma.testDefinition.update({ where: { id: glu.id }, data: { tatMinutes: 60 } });
    assert.equal((await lookup(T().SUPERVISOR, a)).body.turnaround[0].state, "RUNNING");
    await t.prisma.specimen.update({ where: { id: s.id }, data: { collectedAt: new Date(Date.now() - 3 * 3_600_000) } });
    const late = (await lookup(T().SUPERVISOR, a)).body.turnaround[0];
    assert.deepEqual([late.state, late.tatMinutes], ["OVERDUE", 60]);
    assert.ok(late.elapsedMinutes >= 179 && late.dueAt);
  });

  it("report versions, signatory and delivery status are on the lookup, and only for roles that may read reports", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    const s = f.specimens[0]!;
    for (const [action, role] of [["collect", "RECEPTION"], ["receive", "TECHNOLOGIST"], ["process", "TECHNOLOGIST"]] as const) await call(t, "POST", `/specimens/${s.id}/${action}`, { token: T()[role], body: { scannedBarcode: s.barcode } });
    await qcPass(t, lab, lab.instruments.bench, Object.keys(NORMAL));
    await enterAndTechValidate(t, lab, f.orderId, NORMAL);
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const a = await acc(s.id);
    assert.equal((await lookup(T().SUPERVISOR, a)).body.reports.delivery.state, "NOT_RELEASED");
    const signed = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    const rel = await call(t, "POST", `/reports/${signed.body.id}/release`, { token: T().RECEPTION, body: { channels: ["PRINTED"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    const v = (await lookup(T().SUPERVISOR, a)).body;
    assert.equal(v.reports.versions.length, 1);
    assert.deepEqual([v.reports.signatory.staffId, v.reports.signatory.version], [lab.staff.AUTHORIZED_SIGNATORY.id, 1]);
    assert.ok(v.reports.signatory.displayName);
    assert.equal(v.reports.delivery.state, "RELEASED_NO_DELIVERY_RECORD");
    assert.deepEqual(v.reports.delivery.channels, ["PRINTED"]);
    assert.equal(v.turnaround[0].state === "NO_TARGET" || v.turnaround[0].releasedAt !== null, true);
    // a delivery record flips the state
    await call(t, "POST", `/reports/${signed.body.id}/deliver`, { token: T().RECEPTION, body: { recipient: "PATIENT", channels: ["WHATSAPP"] } });
    const sent = (await lookup(T().SUPERVISOR, a)).body.reports.delivery;
    assert.deepEqual([sent.state, sent.deliveries[0].recipientType, sent.deliveries[0].channel], ["DELIVERED", "PATIENT", "WHATSAPP"]);
    // a role without reports.read gets no report section
    const noReports = (await lookup(T().PHLEBOTOMIST, a)).body;
    assert.equal(noReports.reports, null);
  });

  it("late referral: a referral sent to a partner whose published turnaround has passed is reported late; one inside its turnaround, or already returned, is not", async () => {
    const A = lab, B = await makeLab(t);
    const verify = (l: Lab) => t.prisma.facilityVerification.create({ data: { orgId: l.orgId, state: "VERIFIED", licenceAuthority: "MoH (synthetic)", licenceNo: "L-1", licenceExpiresAt: FUTURE, licenceEvidenceRef: "sha256:x", reviewerRef: "r1", approverRef: "r2", validUntil: FUTURE, directorName: "Dr D", directorLicenceNo: "D1" } });
    await verify(A); await verify(B);
    for (const l of [A, B]) assert.equal((await call(t, "PUT", "/participation", { token: l.tokens.OWNER, body: { b2bReferral: true } })).status, 200);
    assert.equal((await call(t, "PUT", "/network/offers", { token: B.tokens.OWNER, body: { testCode: "TSH", price: 90, tatHours: 24 } })).status, 200);
    const inv = await call(t, "POST", "/network/partners", { token: A.tokens.OWNER, body: { partnerSlug: B.slug } });
    const bl = (await call(t, "GET", "/network/partners", { token: B.tokens.OWNER })).body;
    assert.equal((await call(t, "POST", `/network/partners/${bl[0].id}/respond`, { token: B.tokens.OWNER, body: { action: "ACCEPT" } })).body.status, "ACTIVE");
    const f = await makeOrder(t, A, ["TSH"]);
    const s = f.specimens[0]!;
    await call(t, "POST", `/specimens/${s.id}/collect`, { token: A.tokens.RECEPTION, body: { scannedBarcode: s.barcode } });
    const q = (await call(t, "POST", "/network/quotations", { token: A.tokens.RECEPTION, body: { partnerId: inv.body.id, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }] } })).body;
    const r = await call(t, "POST", "/network/referrals", { token: A.tokens.RECEPTION, body: { partnerId: inv.body.id, orderId: f.orderId, quotationId: q.id, specimenIds: [s.id], consentRecorded: true } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const a = await acc(s.id);
    assert.deepEqual((await lookup(A.tokens.SUPERVISOR, a)).body.delayReasons.filter((d: { code: string }) => d.code.startsWith("REFERRAL")), [], "a draft is not late");
    assert.equal((await call(t, "POST", `/network/referrals/${r.body.id}/send`, { token: A.tokens.RECEPTION })).body.status, "SENT");
    assert.deepEqual((await lookup(A.tokens.SUPERVISOR, a)).body.delayReasons.filter((d: { code: string }) => d.code === "REFERRAL_LATE"), [], "inside the partner's 24 h turnaround");
    await t.prisma.referralOrder.update({ where: { id: r.body.id }, data: { sentAt: new Date(Date.now() - 30 * 3_600_000) } });
    const late = (await lookup(A.tokens.SUPERVISOR, a)).body.delayReasons.filter((d: { code: string }) => d.code === "REFERRAL_LATE");
    assert.equal(late.length, 1, "30 h after sending against a published 24 h turnaround");
    await t.prisma.referralOrder.update({ where: { id: r.body.id }, data: { status: "RETURNED", returnedAt: new Date() } });
    assert.deepEqual((await lookup(A.tokens.SUPERVISOR, a)).body.delayReasons.filter((d: { code: string }) => d.code === "REFERRAL_LATE"), [], "a returned referral is no longer late");
  });
});
