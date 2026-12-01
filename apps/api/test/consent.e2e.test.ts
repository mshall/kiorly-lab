import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass } from "./helpers/app";

const FUTURE = new Date(Date.now() + 400 * 86_400_000);
/** E19: purpose-bound consent in front of lab-to-lab sharing (referral data out, results back). Flag LAB_CONSENT_CHECK, OFF by default; parity when off. */
describe("E19 consent: purpose-bound, expiring, revocable consent for cross-tenant result sharing", () => {
  let t: TestApp, A: Lab, B: Lab, C: Lab, partnerId: string, partnerC: string;
  const a = () => A.tokens, b = () => B.tokens;
  const on = () => { process.env.LAB_CONSENT_CHECK = "on"; };
  const off = () => { delete process.env.LAB_CONSENT_CHECK; };
  const verify = (lab: Lab) => t.prisma.facilityVerification.create({ data: { orgId: lab.orgId, state: "VERIFIED", licenceAuthority: "MoH (synthetic)", licenceNo: "L-1", licenceExpiresAt: FUTURE, licenceEvidenceRef: "sha256:x", reviewerRef: "r1", approverRef: "r2", validUntil: FUTURE, directorName: "Dr D", directorLicenceNo: "D1" } });
  before(async () => {
    off();
    t = await bootApp(); A = await makeLab(t); B = await makeLab(t); C = await makeLab(t);
    for (const l of [A, B, C]) { await verify(l); assert.equal((await call(t, "PUT", "/participation", { token: l.tokens.OWNER, body: { b2bReferral: true } })).status, 200); }
    for (const l of [B, C]) { await call(t, "PUT", "/network/offers", { token: l.tokens.OWNER, body: { testCode: "TSH", price: 90, tatHours: 24 } }); }
    for (const [other, set] of [[B, (id: string) => { partnerId = id; }], [C, (id: string) => { partnerC = id; }]] as const) {
      const inv = await call(t, "POST", "/network/partners", { token: A.tokens.OWNER, body: { partnerSlug: other.slug } });
      const row = (await call(t, "GET", "/network/partners", { token: other.tokens.OWNER })).body[0];
      assert.equal((await call(t, "POST", `/network/partners/${row.id}/respond`, { token: other.tokens.OWNER, body: { action: "ACCEPT" } })).body.status, "ACTIVE");
      set(inv.body.id);
    }
  });
  after(async () => { off(); await t.close(); });

  let seq = 0;
  /** A collected order at A with a quotation from partner B (or C). */
  const mk = async (partner = partnerId) => {
    const o = await makeOrder(t, A, ["TSH"], { patient: { ...PATIENT, fullName: `Consent Synthetic ${++seq}`, phone: `+2010000${String(88000 + seq)}` } });
    for (const s of o.specimens) await call(t, "POST", `/specimens/${s.id}/collect`, { token: a().RECEPTION, body: { scannedBarcode: s.barcode } });
    const q = (await call(t, "POST", "/network/quotations", { token: a().RECEPTION, body: { partnerId: partner, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }] } })).body;
    const patientId = o.order.patient.id as string;
    return { o, patientId, body: (over: object = {}) => ({ partnerId: partner, orderId: o.orderId, quotationId: q.id, specimenIds: o.specimens.map((s: any) => s.id), consentRecorded: true, ...over }) };
  };
  const grant = (patientId: string, scopes: string[], over: Record<string, unknown> = {}, lab: Lab = A, grantee: Lab = B) => call(t, "POST", "/consent/grants", { token: lab.tokens.RECEPTION, body: { patientId, granteeOrgId: grantee.orgId, scopes, ...over } });
  /** accept, receive, process, validate, sign, release towards the lab network at B. */
  const performAndRelease = async (referralId: string) => {
    const T = b();
    const inB = (await call(t, "GET", `/network/referrals/${referralId}`, { token: T.RECEPTION })).body;
    assert.equal((await call(t, "POST", `/network/referrals/${referralId}/accept`, { token: T.TECHNOLOGIST })).body.status, "ACCEPTED");
    const rc = await call(t, "POST", `/network/referrals/${referralId}/receive`, { token: T.TECHNOLOGIST, body: { scannedGlobalIds: inB.specimens.map((s: any) => s.globalId), temperatureC: 4 } });
    assert.equal(rc.status, 201, JSON.stringify(rc.body));
    const orderId = rc.body.receivingOrderId as string;
    const o = (await call(t, "GET", `/orders/${orderId}`, { token: T.TECHNOLOGIST })).body;
    for (const s of o.specimens) await call(t, "POST", `/specimens/${s.id}/process`, { token: T.TECHNOLOGIST, body: { scannedBarcode: s.barcode } });
    await qcPass(t, B, B.instruments.bench, Object.keys(NORMAL));
    await enterAndTechValidate(t, B, orderId, NORMAL);
    await call(t, "POST", `/orders/${orderId}/medical-validate`, { token: T.AUTHORIZED_SIGNATORY });
    const signed = await call(t, "POST", `/orders/${orderId}/reports`, { token: T.AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    const rel = await call(t, "POST", `/reports/${signed.body.id}/release`, { token: T.RECEPTION, body: { channels: ["LAB_NETWORK"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
  };
  const statusOf = async (id: string) => (await call(t, "GET", `/network/referrals/${id}`, { token: a().RECEPTION })).body.status as string;

  it("OFF by default: referral and result return behave exactly as before and no consent row is read or written; the consent routes refuse", async () => {
    off();
    assert.equal((await call(t, "GET", "/consent/status", { token: a().RECEPTION })).body.enabled, false);
    const f = await mk();
    const r = await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await call(t, "POST", `/network/referrals/${r.body.id}/send`, { token: a().RECEPTION })).body.status, "SENT");
    await performAndRelease(r.body.id);
    assert.equal(await statusOf(r.body.id), "RETURNED", "results came back with no consent grant on file");
    assert.equal((await call(t, "GET", `/network/referrals/${r.body.id}/results`, { token: a().TECHNOLOGIST })).status, 200);
    assert.equal(await t.prisma.consentLedgerEntry.count({ where: { orgId: { in: [A.orgId, B.orgId, C.orgId] } } }), 0);
    const g = await grant(f.patientId, ["demographics"]);
    assert.equal(g.status, 409); assert.equal(g.body.code, "CONSENT_CHECK_DISABLED");
    assert.equal(await t.prisma.referralEvent.count({ where: { referralId: r.body.id, type: "RESULTS_HELD" } }), 0);
  });

  it("ON: no grant means no sharing; a purpose-bound grant for the right partner and scope allows it", async () => {
    on();
    const f = await mk();
    const denied = await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body() });
    assert.equal(denied.status, 403); assert.equal(denied.body.code, "CONSENT_GRANT_REQUIRED");
    assert.equal((await grant(f.patientId, ["nonsense"])).body.code, "CONSENT_SCOPE_INVALID");
    assert.equal((await grant(f.patientId, ["demographics"], { purpose: "MARKETING" })).body.code, "CONSENT_PURPOSE_INVALID");
    assert.equal((await grant(f.patientId, ["demographics"], { expiresAt: new Date(Date.now() - 1000).toISOString() })).body.code, "CONSENT_EXPIRY_INVALID");
    assert.equal((await grant("nobody", ["demographics"])).status, 404);
    assert.equal((await call(t, "POST", "/consent/grants", { token: a().RECEPTION, body: { patientId: f.patientId, granteeOrgId: "org_unknown", scopes: ["demographics"] } })).status, 404, "grantee must be a partner");
    // a grant for another patient, another partner or another scope does not cover this referral
    const other = await mk();
    await grant(other.patientId, ["demographics"]);
    await grant(f.patientId, ["demographics"], {}, A, C);
    await grant(f.patientId, ["results"]);
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body() })).body.code, "CONSENT_GRANT_REQUIRED", "wrong patient, wrong partner and wrong scope are all refused");
    const g = await grant(f.patientId, ["demographics", "specimen"], { source: "WRITTEN_FORM" });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body() })).status, 201);
  });

  it("results are held without the results scope, recorded, and go home after the patient grants it (retry by the performing lab)", async () => {
    on();
    const f = await mk();
    await grant(f.patientId, ["demographics", "specimen"]);
    const r = await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body() });
    assert.equal((await call(t, "POST", `/network/referrals/${r.body.id}/send`, { token: a().RECEPTION })).body.status, "SENT");
    await performAndRelease(r.body.id);
    assert.equal(await statusOf(r.body.id), "RECEIVED", "results stay with the performing lab");
    assert.equal((await call(t, "GET", `/network/referrals/${r.body.id}/results`, { token: a().TECHNOLOGIST })).status, 404);
    assert.equal(await t.prisma.referralEvent.count({ where: { referralId: r.body.id, type: "RESULTS_HELD" } }), 1);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: B.orgId, action: "network.return_held_no_consent", entityId: r.body.id } }));
    assert.equal(await t.prisma.receivedResult.count({ where: { referralId: r.body.id } }), 0);
    assert.equal(await t.prisma.networkInvoice.count({ where: { referralId: r.body.id } }), 0, "no invoice either: the return is one step");
    const retry1 = await call(t, "POST", `/network/referrals/${r.body.id}/return-results`, { token: b().RECEPTION });
    assert.deepEqual([retry1.status, retry1.body.held, retry1.body.returned], [201, true, false]);
    assert.equal((await grant(f.patientId, ["results"])).status, 201);
    const retry2 = await call(t, "POST", `/network/referrals/${r.body.id}/return-results`, { token: b().RECEPTION });
    assert.deepEqual([retry2.body.returned, retry2.body.held], [true, false]);
    assert.equal(await statusOf(r.body.id), "RETURNED");
    assert.equal((await call(t, "GET", `/network/referrals/${r.body.id}/results`, { token: a().TECHNOLOGIST })).status, 200);
    assert.equal((await call(t, "POST", `/network/referrals/${r.body.id}/return-results`, { token: b().RECEPTION })).body.replayed, true, "returning twice returns once");
    assert.equal(await t.prisma.receivedResult.count({ where: { referralId: r.body.id } }), 1);
    assert.equal((await call(t, "POST", `/network/referrals/${r.body.id}/return-results`, { token: a().RECEPTION })).status, 404, "only the performing lab retries");
  });

  it("revocation takes effect at once: a draft cannot be sent after it, and a re-grant restores sharing; the ledger shows every step and is append-only", async () => {
    on();
    const f = await mk();
    const g = await grant(f.patientId, ["demographics", "specimen", "results"]);
    const r = await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body() });
    assert.equal(r.status, 201);
    const rv = await call(t, "POST", `/consent/grants/${g.body.grantId}/revoke`, { token: a().RECEPTION });
    assert.equal(rv.status, 201, JSON.stringify(rv.body));
    assert.equal((await call(t, "POST", `/consent/grants/${g.body.grantId}/revoke`, { token: a().RECEPTION })).body.code, "CONSENT_ALREADY_REVOKED");
    const blocked = await call(t, "POST", `/network/referrals/${r.body.id}/send`, { token: a().RECEPTION });
    assert.equal(blocked.status, 403); assert.equal(blocked.body.code, "CONSENT_GRANT_REQUIRED");
    assert.equal(await statusOf(r.body.id), "DRAFT");
    assert.equal((await grant(f.patientId, ["demographics"])).status, 201);
    assert.equal((await call(t, "POST", `/network/referrals/${r.body.id}/send`, { token: a().RECEPTION })).body.status, "SENT");
    const hist = (await call(t, "GET", `/consent/patients/${f.patientId}`, { token: a().RECEPTION })).body;
    assert.deepEqual(hist.grants.map((x: any) => x.state), ["REVOKED", "ACTIVE"]);
    const entries = await t.prisma.consentLedgerEntry.findMany({ where: { orgId: A.orgId, patientId: f.patientId }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(entries.map((e) => e.kind), ["GRANTED", "REVOKED", "GRANTED"]);
    await assert.rejects(t.prisma.consentLedgerEntry.update({ where: { id: entries[0]!.id }, data: { scopes: ["results"] } }), /append-only/);
    await assert.rejects(t.prisma.consentLedgerEntry.delete({ where: { id: entries[1]!.id } }), /append-only/);
    for (const action of ["consent.granted", "consent.revoked"]) assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: A.orgId, action } }), action);
  });

  it("an expired grant no longer allows sharing", async () => {
    on();
    const f = await mk();
    assert.equal((await grant(f.patientId, ["demographics"], { expiresAt: new Date(Date.now() + 1200).toISOString() })).status, 201);
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f.body({ consentRecorded: true }) })).status, 201, "inside the validity window");
    await new Promise((r) => setTimeout(r, 1400));
    const f2 = await mk();
    const g2 = await grant(f2.patientId, ["demographics"], { expiresAt: new Date(Date.now() + 1200).toISOString() });
    await new Promise((r) => setTimeout(r, 1400));
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f2.body() })).body.code, "CONSENT_GRANT_REQUIRED");
    assert.equal((await call(t, "GET", `/consent/patients/${f2.patientId}`, { token: a().RECEPTION })).body.grants[0].state, "EXPIRED");
    assert.ok(g2.body.grantId);
  });

  it("organisation isolation and permissions: another lab cannot read, revoke or use A's grants; only consent roles manage", async () => {
    on();
    const f = await mk();
    const g = await grant(f.patientId, ["demographics"]);
    assert.equal((await call(t, "GET", `/consent/patients/${f.patientId}`, { token: B.tokens.OWNER })).body.grants.length, 0);
    assert.equal((await call(t, "POST", `/consent/grants/${g.body.grantId}/revoke`, { token: B.tokens.OWNER })).status, 404);
    assert.equal((await call(t, "POST", "/consent/grants", { token: B.tokens.OWNER, body: { patientId: f.patientId, granteeOrgId: A.orgId, scopes: ["demographics"] } })).status, 404, "B cannot grant on A's patient");
    for (const role of ["PHLEBOTOMIST", "TECHNOLOGIST", "FINANCE"] as const) assert.equal((await call(t, "POST", "/consent/grants", { token: A.tokens[role], body: { patientId: f.patientId, granteeOrgId: B.orgId, scopes: ["demographics"] } })).status, 403, role);
    assert.equal((await call(t, "GET", `/consent/patients/${f.patientId}`, { token: A.tokens.PHLEBOTOMIST })).status, 403);
  });
});
