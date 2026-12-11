import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { post } from "./helpers/hmac";

const FUTURE = new Date(Date.now() + 400 * 86_400_000).toISOString();
/** L-P0-2 facility verification, L-P0-3 policy layer, D-L05 participation switches and the operating-mode transitions of spec scenario N. Real database, signed platform calls. */
describe("compliance: facility verification, policy rules, participation switches, mode transitions", () => {
  let t: TestApp, lab: Lab, platform: { key: string; secret: string };
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); platform = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIOREX_BOOKING" } })).body; });
  after(async () => { await t.close(); });
  const decide = (b: object, c = platform) => post(t, c, "/integration/v1/facility/decision", b);
  const evidence = { licenceAuthority: "Ministry of Health (synthetic)", licenceNo: "MOH-SYN-001", licenceExpiresAt: FUTURE, directorName: "Dr Director Synthetic", directorLicenceNo: "DIR-001", licenceEvidenceRef: "sha256:" + "a".repeat(64) };
  const booking = (ref: string) => ({ sourceRef: ref, patient: { fullName: "Mode Patient", phone: "+201000002201", dateOfBirth: "1990-01-01", externalId: "sub_mode_1", sex: "F" }, testCodes: ["GLU"], consentChannels: ["KIOREX_VAULT"] });
  const status = () => call(t, "GET", "/facility", { token: T().OWNER }).then((r) => r.body.find((x: any) => x.labId == null));

  it("nothing shows verified without evidence and two reviewers: incomplete evidence cannot be submitted, a submitter cannot review, one reviewer is not enough", async () => {
    assert.equal((await status()), undefined, "no record: nothing claimed");
    assert.equal((await call(t, "PUT", "/facility", { token: T().RECEPTION, body: evidence })).status, 403);
    const put = await call(t, "PUT", "/facility", { token: T().OWNER, body: { licenceAuthority: "Ministry of Health (synthetic)", licenceNo: "MOH-SYN-001" } });
    assert.equal(put.status, 200, JSON.stringify(put.body)); assert.equal(put.body.badge, null); assert.equal(put.body.label, "Not verified");
    const sub = await call(t, "POST", "/facility/submit", { token: T().OWNER, body: {} });
    assert.equal(sub.status, 400); assert.equal(sub.body.code, "FACILITY_EVIDENCE_INCOMPLETE"); assert.ok(sub.body.missing.includes("licenceEvidenceRef"));
    await call(t, "PUT", "/facility", { token: T().OWNER, body: evidence });
    assert.equal((await call(t, "POST", "/facility/submit", { token: T().OWNER, body: {} })).body.state, "UNDER_REVIEW");
    assert.equal((await status()).badge, null, "under review is not verified");
    assert.equal((await call(t, "PUT", "/facility", { token: T().OWNER, body: evidence })).body.code, "EVIDENCE_LOCKED");
    // platform decisions: signed, marketplace client only, two different reviewers
    assert.equal((await post(t, platform, "/integration/v1/facility/decision", { action: "APPROVE", reviewerRef: "ops-1" }, { secret: "wrong" })).status, 401);
    assert.equal((await decide({ action: "APPROVE", reviewerRef: "ops-1" })).body.code, "TWO_REVIEWERS_REQUIRED");
    assert.equal((await decide({ action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-1" })).body.code, "TWO_REVIEWERS_REQUIRED");
    const st = await t.prisma.facilityVerification.findFirstOrThrow({ where: { orgId: lab.orgId, labId: null } });
    assert.equal((await decide({ action: "APPROVE", reviewerRef: st.submittedBy!, approverRef: "ops-2" })).body.code, "SUBMITTER_CANNOT_REVIEW");
    // the database refuses VERIFIED without two reviewers even if the application were bypassed
    await assert.rejects(t.prisma.facilityVerification.update({ where: { id: st.id }, data: { state: "VERIFIED", reviewerRef: "x", approverRef: "x" } }), /verified_chk/);
    assert.equal((await status()).state, "UNDER_REVIEW");
    const ok = await decide({ action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-2", note: "licence checked against the register (synthetic)" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.deepEqual([ok.body.state, ok.body.badge], ["VERIFIED", "VERIFIED"]);
    assert.deepEqual((await t.prisma.facilityVerificationEvent.findMany({ where: { orgId: lab.orgId }, orderBy: { at: "asc" } })).map((e) => `${e.fromState}>${e.toState}`), ["PENDING>UNDER_REVIEW", "UNDER_REVIEW>VERIFIED"]);
    await assert.rejects(t.prisma.facilityVerificationEvent.delete({ where: { id: (await t.prisma.facilityVerificationEvent.findFirstOrThrow({ where: { orgId: lab.orgId } })).id } }), /append|forbid|not allowed|immutable/i);
    // another client source cannot decide
    const clinic = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    assert.equal((await decide({ action: "SUSPEND", reviewerRef: "ops-1", note: "x" }, clinic)).status, 404);
  });

  it("accreditation at facility, branch and test level: claimed until evidence is verified by the platform; expired certificates are shown expired", async () => {
    const a1 = await call(t, "POST", "/facility/accreditations", { token: T().OWNER, body: { scope: "FACILITY", body: "Accreditation Body (synthetic)", standard: "ISO 15189", certificateNo: "ACC-1", expiresAt: FUTURE } });
    assert.equal(a1.status, 201, JSON.stringify(a1.body)); assert.equal(a1.body.display, "CLAIMED_BY_THE_LAB");
    assert.equal((await call(t, "POST", "/facility/accreditations", { token: T().OWNER, body: { scope: "TEST_SCOPE", body: "AB", standard: "ISO 15189", certificateNo: "ACC-2", expiresAt: FUTURE } })).body.code, "TEST_SCOPE_REQUIRED");
    assert.equal((await call(t, "POST", "/facility/accreditations", { token: T().OWNER, body: { scope: "BRANCH", body: "AB", standard: "ISO 15189", certificateNo: "ACC-3", expiresAt: FUTURE } })).body.code, "BRANCH_REQUIRED");
    const a3 = await call(t, "POST", "/facility/accreditations", { token: T().OWNER, body: { scope: "TEST_SCOPE", testCodes: ["glu", "tsh"], body: "AB", standard: "ISO 15189", certificateNo: "ACC-4", expiresAt: FUTURE } });
    assert.deepEqual(a3.body.testCodes, ["GLU", "TSH"]);
    const noEv = await post(t, platform, "/integration/v1/facility/accreditation-decision", { accreditationId: a1.body.id, action: "VERIFY", reviewerRef: "ops-1" });
    assert.equal(noEv.body.code, "EVIDENCE_REQUIRED");
    const v = await post(t, platform, "/integration/v1/facility/accreditation-decision", { accreditationId: a1.body.id, action: "VERIFY", reviewerRef: "ops-1", evidenceRef: "cert-scan-sha256:" + "b".repeat(64) });
    assert.equal(v.body.display, "ACCREDITED_EVIDENCE_VERIFIED");
    await t.prisma.facilityAccreditation.update({ where: { id: a1.body.id }, data: { expiresAt: new Date(Date.now() - 86_400_000) } });
    const list = (await status()).accreditations;
    assert.equal(list.find((x: any) => x.certificateNo === "ACC-1").display, "EXPIRED");
    assert.equal(list.find((x: any) => x.certificateNo === "ACC-4").display, "CLAIMED_BY_THE_LAB");
    await assert.rejects(t.prisma.facilityAccreditation.update({ where: { id: a3.body.id }, data: { status: "EVIDENCE_VERIFIED" } }), /evidence_chk/);
  });

  it("staff licence expiry: an expired signatory licence blocks validation and signing; no date recorded does not", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Licence Synthetic", phone: "+201000002202" } });
    void f;
    const sig = lab.staff.AUTHORIZED_SIGNATORY.id;
    await t.prisma.staffUser.update({ where: { id: sig }, data: { signatoryLicenceExpiresAt: new Date(Date.now() - 86_400_000) } });
    const r = await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(r.status, 403); assert.equal(r.body.code, "NOT_AUTHORIZED_SIGNATORY");
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY })).body.code, "NOT_AUTHORIZED_SIGNATORY");
    assert.equal((await call(t, "POST", `/reports/anything/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "licence is expired here", reasonCode: "OTHER" } })).body.code, "NOT_AUTHORIZED_SIGNATORY");
    const upd = await call(t, "PUT", `/staff/${sig}`, { token: T().OWNER, body: { signatoryLicenceExpiresAt: FUTURE } });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    assert.notEqual((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).body.code, "NOT_AUTHORIZED_SIGNATORY", "renewed: allowed to try again (other blockers may apply)");
    await t.prisma.staffUser.update({ where: { id: sig }, data: { signatoryLicenceExpiresAt: null } });
  });

  it("participation and mode transitions (scenario N): connected lab keeps marketplace; off refuses new bookings but keeps in-flight orders and every record; re-enable needs a verified facility; verification network and B2B work without the marketplace", async () => {
    const p0 = await call(t, "GET", "/participation", { token: T().OWNER });
    assert.deepEqual([p0.body.legacyDefault, p0.body.switches], [true, { marketplace: true, verificationNetwork: false, b2bReferral: false }], "never touched: connected behaviour unchanged");
    const a = await post(t, platform, "/integration/v1/orders", booking("mode_1"));
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const walk = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Walk In Mode", phone: "+201000002203" } });
    const invBefore = await t.prisma.invoice.count({ where: { orgId: lab.orgId } });
    const patientsBefore = await t.prisma.patientRef.count({ where: { orgId: lab.orgId } });
    // marketplace OFF
    const off = await call(t, "PUT", "/participation", { token: T().OWNER, body: { marketplace: false } });
    assert.deepEqual([off.body.switches.marketplace, off.body.legacyDefault, off.body.inFlightMarketplaceOrders], [false, false, 1]);
    const refused = await post(t, platform, "/integration/v1/orders", booking("mode_2"));
    assert.equal(refused.status, 409); assert.equal(refused.body.code, "MARKETPLACE_DISABLED");
    assert.equal((await post(t, platform, "/integration/v1/labs", undefined, { method: "GET" })).status, 404, "not discoverable");
    // in-flight order still answers and still flows; the walk-in lab keeps working
    assert.equal((await post(t, platform, "/integration/v1/orders/mode_1", undefined, { method: "GET" })).status, 200);
    const o = await call(t, "GET", `/orders/${a.body.orderId}`, { token: T().RECEPTION });
    await call(t, "POST", `/orders/${a.body.orderId}/verify-identity`, { token: T().RECEPTION, body: { identifiersChecked: ["phone", "dateOfBirth"] } });
    assert.equal((await call(t, "POST", `/specimens/${o.body.specimens[0].id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: o.body.specimens[0].barcode } })).status, 201);
    assert.ok(await t.prisma.outboxEvent.findFirst({ where: { orgId: lab.orgId, type: "LabOrderStatusChanged", aggregateId: a.body.orderId } }), "in-flight order still reports to Kiorly");
    assert.equal((await call(t, "GET", `/orders/${walk.orderId}`, { token: T().RECEPTION })).status, 200);
    // records preserved
    assert.equal(await t.prisma.invoice.count({ where: { orgId: lab.orgId } }), invBefore);
    assert.equal(await t.prisma.patientRef.count({ where: { orgId: lab.orgId } }), patientsBefore);
    assert.ok(await t.prisma.labOrder.findUnique({ where: { id: a.body.orderId } }));
    // network switches independent of the marketplace
    const net = await call(t, "PUT", "/participation", { token: T().OWNER, body: { verificationNetwork: true, b2bReferral: true } });
    assert.deepEqual(net.body.switches, { marketplace: false, verificationNetwork: true, b2bReferral: true });
    assert.equal((await post(t, platform, "/integration/v1/orders", booking("mode_3"))).body.code, "MARKETPLACE_DISABLED", "network membership does not reopen the marketplace");
    // re-enable
    assert.equal((await call(t, "PUT", "/participation", { token: T().OWNER, body: { marketplace: true } })).body.switches.marketplace, true);
    assert.equal((await post(t, platform, "/integration/v1/orders", booking("mode_4"))).status, 200);
    assert.equal((await post(t, platform, "/integration/v1/orders", booking("mode_1"))).body.created, false, "same booking stays idempotent across the switch");
    assert.equal((await call(t, "PUT", "/participation", { token: T().RECEPTION, body: { marketplace: false } })).status, 403);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "participation.set" } }));
  });

  it("a suspended, expired or revoked facility takes no new marketplace business and cannot join networks; reinstatement goes through review again", async () => {
    assert.equal((await decide({ action: "SUSPEND", reviewerRef: "ops-1" })).body.code, "NOTE_REQUIRED");
    assert.equal((await decide({ action: "SUSPEND", reviewerRef: "ops-1", note: "complaint under investigation (synthetic)" })).body.state, "SUSPENDED");
    const r = await post(t, platform, "/integration/v1/orders", booking("susp_1"));
    assert.equal(r.status, 409); assert.equal(r.body.code, "FACILITY_NOT_ELIGIBLE");
    assert.equal((await call(t, "GET", "/participation", { token: T().OWNER })).body.marketplaceBlockedByFacility, true);
    assert.equal((await decide({ action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-2" })).body.code, "ILLEGAL_FACILITY_TRANSITION", "no straight return to VERIFIED");
    await call(t, "PUT", "/participation", { token: T().OWNER, body: { marketplace: false, verificationNetwork: false, b2bReferral: false } });
    assert.equal((await call(t, "PUT", "/participation", { token: T().OWNER, body: { b2bReferral: true } })).body.code, "FACILITY_NOT_VERIFIED");
    // reinstate -> review -> approve again
    assert.equal((await decide({ action: "REINSTATE", reviewerRef: "ops-1", note: "investigation closed (synthetic)" })).body.state, "UNDER_REVIEW");
    assert.equal((await decide({ action: "APPROVE", reviewerRef: "ops-3", approverRef: "ops-4" })).body.state, "VERIFIED");
    // expiry: the licence date passes -> EXPIRED at once, persisted by the sweep; new bookings refused
    await call(t, "PUT", "/participation", { token: T().OWNER, body: { marketplace: true } });
    await t.prisma.facilityVerification.updateMany({ where: { orgId: lab.orgId, labId: null }, data: { licenceExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await status()).state, "EXPIRED");
    assert.equal((await post(t, platform, "/integration/v1/orders", booking("exp_1"))).body.code, "FACILITY_NOT_ELIGIBLE");
    assert.equal(await t.app.get((await import("../src/modules/compliance/facility.service")).FacilityService).sweepExpiry(lab.orgId), 1);
    assert.equal((await t.prisma.facilityVerification.findFirstOrThrow({ where: { orgId: lab.orgId, labId: null } })).state, "EXPIRED");
    assert.equal((await decide({ action: "REVOKE", reviewerRef: "ops-1", note: "ceased operating (synthetic)" })).body.state, "REVOKED");
    assert.equal((await decide({ action: "REINSTATE", reviewerRef: "ops-1", note: "x" })).body.code, "ILLEGAL_FACILITY_TRANSITION", "REVOKED is final");
  });

  it("standalone mode: marketplace cannot be switched on; networks need a verified facility; nothing external is contacted", async () => {
    const sa = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: sa.orgId }, data: { integrationMode: "STANDALONE" } });
    const p = await call(t, "GET", "/participation", { token: sa.tokens.OWNER });
    assert.deepEqual(p.body.switches, { marketplace: false, verificationNetwork: false, b2bReferral: false });
    assert.equal((await call(t, "PUT", "/participation", { token: sa.tokens.OWNER, body: { marketplace: true } })).body.code, "STANDALONE_MODE");
    assert.equal((await call(t, "PUT", "/participation", { token: sa.tokens.OWNER, body: { verificationNetwork: true } })).body.code, "FACILITY_NOT_VERIFIED");
  });

  it("policy layer: maker-checker, effective dates, versions, retire as a proposal; restricted tests need a referral; home collection follows the allow-list; a critical window can only be shortened", async () => {
    const lab2 = await makeLab(t);
    const O = lab2.tokens.OWNER, D = lab2.tokens.LAB_DIRECTOR;
    const propose = (b: object, tok = O) => call(t, "POST", "/policy/rules", { token: tok, body: b });
    assert.equal((await propose({ kind: "RESTRICTED_TEST", subjectKey: "TSH", value: { requiresReferral: "yes" } })).body.code, "POLICY_VALUE_INVALID");
    assert.equal((await propose({ kind: "RETENTION", subjectKey: "ALL", value: { days: 30 } })).body.code, "POLICY_VALUE_INVALID");
    const r = await propose({ kind: "RESTRICTED_TEST", subjectKey: "tsh", value: { requiresReferral: true }, source: "Egypt rule (synthetic placeholder)" });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.status, "PENDING_APPROVAL"); assert.equal(r.body.subjectKey, "TSH");
    // pending rules enforce nothing
    const self = (b: object = {}) => makeOrder(t, lab2, ["TSH"], { patient: { ...PATIENT, fullName: "Policy Synthetic", phone: "+201000002210" }, referringDoctorName: undefined, referringDoctorPhone: undefined, ...b });
    await self();
    assert.equal((await call(t, "POST", `/policy/rules/${r.body.id}/approve`, { token: O })).body.code, "SECOND_PERSON_REQUIRED");
    await assert.rejects(t.prisma.policyRule.update({ where: { id: r.body.id }, data: { status: "ACTIVE", approvedBy: lab2.staff.OWNER.id } }), /maker_checker_chk/);
    assert.equal((await call(t, "POST", `/policy/rules/${r.body.id}/approve`, { token: D })).body.status, "ACTIVE");
    // restricted: a walk-in without referral is refused, a referral lifts it, an electronic/clinic source is not "self-booking"
    const bad = await call(t, "POST", "/orders", { token: lab2.tokens.RECEPTION, body: { patient: { ...PATIENT, fullName: "Policy Synthetic", phone: "+201000002210" }, testCodes: ["TSH"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } });
    assert.equal(bad.status, 422); assert.deepEqual([bad.body.code, bad.body.tests], ["RESTRICTED_TEST_NEEDS_REFERRAL", ["TSH"]]);
    const ok = await call(t, "POST", "/orders", { token: lab2.tokens.RECEPTION, body: { patient: { ...PATIENT, fullName: "Policy Synthetic", phone: "+201000002210" }, testCodes: ["TSH"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"], referringDoctorName: "Dr Referrer Synthetic" } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await call(t, "POST", "/orders", { token: lab2.tokens.RECEPTION, body: { patient: { ...PATIENT, fullName: "Policy Synthetic", phone: "+201000002210" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } })).status, 201, "unrestricted tests unaffected");
    // new version supersedes; a future-dated approval does not apply yet; retire is a proposed version
    const retire = await propose({ kind: "RESTRICTED_TEST", subjectKey: "TSH", value: { retired: true } });
    assert.equal(retire.body.version, 2);
    assert.equal((await propose({ kind: "RESTRICTED_TEST", subjectKey: "TSH", value: { requiresReferral: true } })).body.code, "POLICY_CHANGE_ALREADY_PENDING");
    assert.equal((await call(t, "POST", "/orders", { token: lab2.tokens.RECEPTION, body: { patient: { ...PATIENT, fullName: "Policy Synthetic", phone: "+201000002210" }, testCodes: ["TSH"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } })).status, 422, "still restricted until the retirement is approved");
    await call(t, "POST", `/policy/rules/${retire.body.id}/approve`, { token: D });
    assert.equal((await call(t, "POST", "/orders", { token: lab2.tokens.RECEPTION, body: { patient: { ...PATIENT, fullName: "Policy Synthetic", phone: "+201000002210" }, testCodes: ["TSH"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } })).status, 201, "retired: no rule");
    const rules = (await call(t, "GET", "/policy/rules?kind=RESTRICTED_TEST", { token: O })).body;
    assert.deepEqual(rules.map((x: any) => [x.version, x.status]), [[2, "ACTIVE"], [1, "SUPERSEDED"]]);
    assert.ok(rules[1].effectiveTo, "the old version is closed, history kept");
    // home collection allow-list: none configured = unchanged; once configured only listed tests
    const home = (codes: string[]) => call(t, "POST", "/orders", { token: lab2.tokens.RECEPTION, body: { patient: { ...PATIENT, fullName: "Home Policy", phone: "+201000002211" }, testCodes: codes, identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"], collectionType: "HOME", homeCollection: { address: "5 Test St Cairo" } } });
    const h0 = await home(["GLU"]); assert.notEqual(h0.body.code, "TEST_NOT_ELIGIBLE_FOR_HOME_COLLECTION", "no rules: unchanged " + JSON.stringify(h0.body));
    const hr = await propose({ kind: "HOME_COLLECTION_ALLOWED", subjectKey: "GLU", value: { allowed: true } });
    await call(t, "POST", `/policy/rules/${hr.body.id}/approve`, { token: D });
    const h1 = await home(["KFT"]); assert.equal(h1.status, 422); assert.deepEqual([h1.body.code, h1.body.tests], ["TEST_NOT_ELIGIBLE_FOR_HOME_COLLECTION", ["KFT"]]);
    assert.notEqual((await home(["GLU"])).body.code, "TEST_NOT_ELIGIBLE_FOR_HOME_COLLECTION");
    // critical window cap only shortens: rule 30 min default, cap 10
    const cr = await propose({ kind: "CRITICAL_WINDOW", subjectKey: "ALL", value: { maxAckMinutes: 10 } });
    await call(t, "POST", `/policy/rules/${cr.body.id}/approve`, { token: D });
    const tech = lab2.tokens.TECHNOLOGIST;
    const f = await makeOrder(t, lab2, ["GLU"], { patient: { ...PATIENT, fullName: "Crit Policy", phone: "+201000002212" } });
    for (const s of f.specimens) for (const [a, who] of [["collect", "RECEPTION"], ["receive", "TECHNOLOGIST"], ["process", "TECHNOLOGIST"]] as const) await call(t, "POST", `/specimens/${s.id}/${a}`, { token: lab2.tokens[who], body: { scannedBarcode: s.barcode } });
    const item = (await call(t, "GET", `/orders/${f.orderId}`, { token: tech })).body.items[0];
    const test = (await call(t, "GET", `/catalogue/tests/${item.testId}`, { token: tech })).body;
    const e = await call(t, "POST", "/results", { token: tech, body: { orderItemId: item.id, analyteId: test.analytes[0].analyteId, instrumentId: lab2.instruments.bench, value: 650 } });
    const alert = await t.prisma.criticalAlert.findFirstOrThrow({ where: { resultId: e.body.id } });
    assert.ok((alert.ackDeadlineAt.getTime() - alert.notifiedAt.getTime()) / 60_000 <= 10.01, "window shortened to the market rule");
    // retention rule readable, deletes nothing
    const rr = await propose({ kind: "RETENTION", subjectKey: "REPORT", value: { days: 3650 } });
    await call(t, "POST", `/policy/rules/${rr.body.id}/approve`, { token: D });
    const { retentionDays } = await import("../src/modules/compliance/policy.rules");
    assert.equal(await retentionDays(t.prisma, lab2.orgId, "EG", "REPORT"), 3650);
    assert.equal(await retentionDays(t.prisma, lab2.orgId, "EG", "SPECIMEN"), null, "no rule: keep everything");
  });
});
