import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateEvent } from "@kiorly/contracts";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, releaseOrder } from "./helpers/app";

/** ADR-080: LabReportRevoked through the outbox, maker-checker on revoke, LabStructuredResultsShared on a consented vault release. Real database. */
describe("report revocation: closed reason code, maker-checker, outbox; structured results only to a consenting vault", () => {
  let t: TestApp;
  let lab: Lab;
  const T = () => lab.tokens;
  const events = (orgId: string, type: string) => t.prisma.outboxEvent.findMany({ where: { orgId, type }, orderBy: { occurredAt: "asc" } });
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  let rid: string;
  it("default with two active signatories: a revoke request needs a DIFFERENT signatory; nothing is revoked until then", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Revoke One Synthetic", phone: "+201000009901" } });
    rid = (await releaseOrder(t, lab, f)).reportId;
    const pol = await call(t, "GET", "/report-revocations/policy", { token: T().RECEPTION });
    assert.deepEqual([pol.body.mode, pol.body.exception, pol.body.activeSignatories, pol.body.setting], ["TWO_PERSON", false, 2, null]);
    const req = await call(t, "POST", `/reports/${rid}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "attached to the wrong patient record", reasonCode: "WRONG_PATIENT" } });
    assert.equal(req.status, 201, JSON.stringify(req.body));
    assert.deepEqual([req.body.status, req.body.needsDifferentSignatory], ["PENDING_APPROVAL", true]);
    const ref = (await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: rid } })).ref;
    assert.equal((await call(t, "GET", `/public/verify/ref/${ref}`)).body.status, "VALID", "still valid while pending");
    assert.equal((await events(lab.orgId, "LabReportRevoked")).length, 0, "no event before approval");
    // a second request for the same version is refused; the requester cannot approve; a non-signatory cannot approve
    assert.equal((await call(t, "POST", `/reports/${rid}/revoke`, { token: T().LAB_DIRECTOR, body: { reason: "another reason for the same report", reasonCode: "OTHER" } })).body.code, "REVOKE_ALREADY_REQUESTED");
    const self = await call(t, "POST", `/report-revocations/${req.body.requestId}/approve`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(self.status, 403); assert.equal(self.body.code, "SECOND_SIGNATORY_REQUIRED");
    assert.equal((await call(t, "POST", `/report-revocations/${req.body.requestId}/approve`, { token: T().TECHNOLOGIST })).status, 403);
    assert.equal((await call(t, "POST", `/report-revocations/${req.body.requestId}/approve`, { token: T().RECEPTION })).status, 403);
    // the database also refuses a self-approval
    await assert.rejects(t.prisma.reportRevocationRequest.update({ where: { id: req.body.requestId }, data: { status: "APPROVED", decidedBy: lab.staff.AUTHORIZED_SIGNATORY.id } }), /checker_chk/);
    const list = await call(t, "GET", "/report-revocations?status=PENDING", { token: T().RECEPTION });
    assert.equal(list.body.length, 1);
    // different signatory approves: revoked, event emitted, both steps audited
    const ok = await call(t, "POST", `/report-revocations/${req.body.requestId}/approve`, { token: T().LAB_DIRECTOR });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.status, "REVOKED");
    assert.equal((await call(t, "GET", `/public/verify/ref/${ref}`)).body.status, "REVOKED");
    const ver = await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: rid } });
    assert.deepEqual([ver.revokeReasonCode, ver.revokeApprovedBy, ver.revokeException, ver.revokedBy], ["WRONG_PATIENT", lab.staff.LAB_DIRECTOR.id, false, lab.staff.AUTHORIZED_SIGNATORY.id]);
    for (const action of ["report.revoke_requested", "report.revoke_approved", "report.revoke"]) assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action, entityId: rid } }), action);
    const evs = await events(lab.orgId, "LabReportRevoked");
    assert.equal(evs.length, 1);
    const data = (evs[0]!.payload as any).data;
    assert.equal(validateEvent("LabReportRevoked", evs[0]!.payload).valid, true, JSON.stringify(validateEvent("LabReportRevoked", evs[0]!.payload)));
    assert.deepEqual([data.reportId, data.reasonCode, data.reportVersion], [rid, "WRONG_PATIENT", 1]);
    assert.ok(!JSON.stringify(evs[0]!.payload).includes("wrong patient record"), "free text never leaves the lab");
    assert.ok(!/Revoke One|fullName|values/.test(JSON.stringify(evs[0]!.payload)));
    assert.equal((await call(t, "POST", `/report-revocations/${req.body.requestId}/approve`, { token: T().LAB_DIRECTOR })).body.code, "REVOCATION_REQUEST_NOT_PENDING");
  });

  it("reject and withdraw: nothing is revoked, the request closes, both audited; closed reason code is validated", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Revoke Two Synthetic", phone: "+201000009902" } });
    const id = (await releaseOrder(t, lab, f)).reportId;
    assert.equal((await call(t, "POST", `/reports/${id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "attached to the wrong patient record", reasonCode: "NOT_A_CODE" } })).status, 400);
    const r1 = (await call(t, "POST", `/reports/${id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "possible clerical error in the name", reasonCode: "CLERICAL_ERROR" } })).body;
    const rej = await call(t, "POST", `/report-revocations/${r1.requestId}/decline`, { token: T().LAB_DIRECTOR, body: { note: "checked, name is correct" } });
    assert.equal(rej.body.status, "REJECTED");
    const ref = (await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: id } })).ref;
    assert.equal((await call(t, "GET", `/public/verify/ref/${ref}`)).body.status, "VALID");
    const r2 = (await call(t, "POST", `/reports/${id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "second thought about this report" } })).body;
    assert.equal(r2.status, "PENDING_APPROVAL");
    assert.equal((await call(t, "POST", `/report-revocations/${r2.requestId}/decline`, { token: T().AUTHORIZED_SIGNATORY })).body.status, "CANCELLED");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "report.revoke_rejected", entityId: id } }));
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "report.revoke_cancelled", entityId: id } }));
  });

  it("a lab with one signatory revokes alone, flagged as an exception; the owner can choose single or require-second and the flag follows", async () => {
    const solo = await makeLab(t);
    await t.prisma.staffUser.update({ where: { id: solo.staff.LAB_DIRECTOR.id }, data: { signatoryLicenceNo: null } });
    const f = await makeOrder(t, solo, ["GLU"], { patient: { ...PATIENT, fullName: "Solo Synthetic", phone: "+201000009903" } });
    const id = (await releaseOrder(t, solo, f)).reportId;
    const pol = await call(t, "GET", "/report-revocations/policy", { token: solo.tokens.RECEPTION });
    assert.deepEqual([pol.body.mode, pol.body.exception, pol.body.exceptionCode, pol.body.activeSignatories], ["SINGLE", true, "SINGLE_SIGNATORY_LAB", 1]);
    const r = await call(t, "POST", `/reports/${id}/revoke`, { token: solo.tokens.AUTHORIZED_SIGNATORY, body: { reason: "wrong document was attached", reasonCode: "WRONG_DOCUMENT" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.status, r.body.exception], ["REVOKED", true]);
    assert.equal((await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: id } })).revokeException, true);
    assert.equal((await events(solo.orgId, "LabReportRevoked")).length, 1);
    // explicit setting through the settings API (owner only); invalid values refused
    assert.equal((await call(t, "PUT", "/settings", { token: solo.tokens.RECEPTION, body: { reportRevokeApproval: "SINGLE_SIGNATORY" } })).status, 403);
    assert.equal((await call(t, "PUT", "/settings", { token: solo.tokens.OWNER, body: { reportRevokeApproval: "NOPE" } })).status, 400);
    const s = await call(t, "PUT", "/settings", { token: solo.tokens.OWNER, body: { reportRevokeApproval: "REQUIRE_SECOND_SIGNATORY" } });
    assert.equal(s.body.reportRevokeApproval, "REQUIRE_SECOND_SIGNATORY");
    assert.equal((await call(t, "GET", "/report-revocations/policy", { token: solo.tokens.RECEPTION })).body.exceptionCode, "NO_SECOND_SIGNATORY", "never makes a report irrevocable");
    // the main lab chooses single on purpose: flagged because a second person existed
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: "SINGLE_SIGNATORY" } });
    assert.equal((await call(t, "GET", "/report-revocations/policy", { token: T().RECEPTION })).body.exceptionCode, "POLICY_SINGLE_CHOSEN");
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: null } });
  });

  it("standalone mode writes no outbox rows for a revoke (the maker-checker still applies)", async () => {
    const sa = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: sa.orgId }, data: { integrationMode: "STANDALONE" } });
    const f = await makeOrder(t, sa, ["GLU"], { patient: { ...PATIENT, fullName: "Standalone Synthetic", phone: "+201000009904" } });
    const id = (await releaseOrder(t, sa, f)).reportId;
    const q = await call(t, "POST", `/reports/${id}/revoke`, { token: sa.tokens.AUTHORIZED_SIGNATORY, body: { reason: "wrong patient attached again", reasonCode: "WRONG_PATIENT" } });
    assert.equal(q.body.status, "PENDING_APPROVAL");
    assert.equal((await call(t, "POST", `/report-revocations/${q.body.requestId}/approve`, { token: sa.tokens.LAB_DIRECTOR })).body.status, "REVOKED");
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: sa.orgId } }), 0);
  });

  it("structured results: sent only through a consented KIOREX_VAULT release with the vault's consent reference; original value, unit, interval, method and verifyRef kept; replays collapse", async () => {
    const f = await makeOrder(t, lab, ["GLU", "CBC"], { consentChannels: ["PRINTED", "KIOREX_VAULT"], vaultConsentToken: "ct_vault_synthetic_0001", patient: { ...PATIENT, fullName: "Vault Synthetic", phone: "+201000009905", externalId: "sub_vault_synth" } });
    const { reportId } = await releaseOrder(t, lab, f, { channels: ["PRINTED"] });
    assert.equal((await events(lab.orgId, "LabStructuredResultsShared")).filter((e) => e.aggregateId === reportId).length, 0, "no vault release, no values leave");
    assert.equal((await call(t, "POST", `/reports/${reportId}/release`, { token: T().RECEPTION, body: { channels: ["KIOREX_VAULT"] } })).status, 201);
    const evs = (await events(lab.orgId, "LabStructuredResultsShared")).filter((e) => e.aggregateId === reportId);
    assert.equal(evs.length, 1);
    const v = validateEvent("LabStructuredResultsShared", evs[0]!.payload);
    assert.equal(v.valid, true, JSON.stringify(v));
    const d = (evs[0]!.payload as any).data;
    const ver = await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: reportId } });
    assert.deepEqual([d.consentToken, d.verifyRef, d.patientRef, d.reportVersion], ["ct_vault_synthetic_0001", ver.ref, "sub_vault_synth", 1]);
    assert.equal(d.performingLab.labId, lab.labId);
    const glu = d.items.find((i: any) => i.analyteName.toLowerCase().includes("gluc"));
    assert.ok(glu, JSON.stringify(d.items.map((i: any) => i.analyteName)));
    assert.deepEqual([glu.valueType, glu.value, typeof glu.value, glu.flag], ["NUMERIC", 85, "number", "NORMAL"]);
    assert.ok(glu.unit && glu.refLow != null && glu.refHigh != null && glu.method, JSON.stringify(glu));
    // the PHI-free LabResultReleased still carries no values
    assert.ok(!JSON.stringify((await events(lab.orgId, "LabResultReleased")).find((e) => e.aggregateId === reportId)!.payload).includes('"value"'));
    // releasing again changes nothing
    await call(t, "POST", `/reports/${reportId}/release`, { token: T().RECEPTION, body: { channels: ["KIOREX_VAULT", "PRINTED"] } });
    assert.equal((await events(lab.orgId, "LabStructuredResultsShared")).filter((e) => e.aggregateId === reportId).length, 1);
  });

  it("no vault consent reference, or no consent for the vault channel: nothing is shared and the reason is audited", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED", "KIOREX_VAULT"], patient: { ...PATIENT, fullName: "Vault NoToken", phone: "+201000009906" } });
    const { reportId } = await releaseOrder(t, lab, f, { channels: ["KIOREX_VAULT"] });
    assert.equal((await events(lab.orgId, "LabStructuredResultsShared")).filter((e) => e.aggregateId === reportId).length, 0);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "report.structured_not_shared", entityId: reportId } }));
    // no consent for the vault: the release itself is refused (existing consent enforcement)
    const g = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED"], vaultConsentToken: "ct_should_be_ignored_01", patient: { ...PATIENT, fullName: "Vault NoConsent", phone: "+201000009907" } });
    assert.equal((await t.prisma.labOrder.findUniqueOrThrow({ where: { id: g.orderId } })).vaultConsentToken, null, "a token without vault consent is not stored");
    assert.equal((await releaseOrder(t, lab, g, { channels: ["PRINTED"] })).reportId.length > 0, true);
  });
});
