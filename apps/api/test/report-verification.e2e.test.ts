import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { ReportsService } from "../src/modules/release/reports.service";
import { type Lab, type TestApp, NORMAL, PATIENT, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, releaseOrder, toProcessing } from "./helpers/app";

/** ADR-064: report verification v2. Real database, real PDFs, real HTTP. */
describe("report verification v2: opaque ref, attestation, tamper check, revocation, legacy honesty", () => {
  let t: TestApp;
  let lab: Lab;
  const T = () => lab.tokens;
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const clearThrottle = () => t.prisma.$executeRawUnsafe(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'report-verify:%'`);
  // ADR-066: this file tests verification and the revoke effects with one-step revoke; the maker-checker flow is tested in report-revocation.e2e.test.ts
  before(async () => { t = await bootApp(); lab = await makeLab(t); await t.prisma.tenant.update({ where: { id: lab.orgId }, data: { reportRevokeApproval: "SINGLE_SIGNATORY" } }); await clearThrottle(); });
  after(async () => { await clearThrottle(); await t.close(); });

  let v1: { id: string; verification: { ref: string; shortCode: string; assurance: string; url: string } };
  let orderId: string;
  let secureLink: string;

  it("signing creates the handle in the same transaction; the PDF carries the human code; the QR target uses the opaque ref, not the report id", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED", "PATIENT_LINK_OTP", "REFERRER_PORTAL"], patient: { ...PATIENT, fullName: "Verify Patient Synthetic", phone: "+201000008801" } });
    orderId = f.orderId;
    await toProcessing(t, lab, f); await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    await enterAndTechValidate(t, lab, f.orderId, { ...NORMAL, GLU: 90 });
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const signed = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    v1 = signed.body;
    assert.equal(v1.verification.assurance, "PLATFORM_ATTESTED");
    assert.match(v1.verification.ref, /^[A-Za-z0-9_-]{24}$/);
    assert.match(v1.verification.shortCode, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    assert.ok(v1.verification.url.endsWith(`/verify/${v1.verification.ref}`) && !v1.verification.url.includes(v1.id));
    const pdf = await call(t, "GET", `/reports/${v1.id}/pdf`, { token: T().RECEPTION });
    assert.equal(pdf.raw.subarray(0, 5).toString(), "%PDF-");
    // the stored hash is the hash of the stored PDF
    const row = await t.prisma.reportVersion.findUniqueOrThrow({ where: { id: v1.id } });
    assert.equal(row.contentHash, sha(pdf.raw));
    const rel = await call(t, "POST", `/reports/${v1.id}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    secureLink = rel.body.secureLink;
    // staff can read the handle; another lab cannot
    const mine = await call(t, "GET", `/reports/${v1.id}/verification`, { token: T().RECEPTION });
    assert.equal(mine.status, 200); assert.equal(mine.body.ref, v1.verification.ref); assert.equal(mine.body.notALegalSignature, true);
    const other = await makeLab(t);
    assert.equal((await call(t, "GET", `/reports/${v1.id}/verification`, { token: other.tokens.RECEPTION })).status, 404, "cross-tenant");
  });

  it("public verify by ref and by typed short code: VALID, attested, honest labels, no patient or order data, no caching", async () => {
    const a = await call(t, "GET", `/public/verify/ref/${v1.verification.ref}`);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual([a.body.status, a.body.valid, a.body.superseded, a.body.assurance, a.body.integrity, a.body.notALegalSignature, a.body.version], ["VALID", true, false, "PLATFORM_ATTESTED", "ATTESTATION_OK", true, 1]);
    assert.equal(a.headers.get("cache-control"), "no-store");
    const text = JSON.stringify(a.body);
    assert.ok(!/Verify Patient|fullName|orderId|patient|13\.5|mg\/dL|contentHash/i.test(text), "no patient, order or hash data: " + text);
    const typed = v1.verification.shortCode.toLowerCase().replace(/-/g, " ");
    const b = await call(t, "GET", `/public/verify/ref/${encodeURIComponent(typed)}`);
    assert.equal(b.status, 200); assert.equal(b.body.status, "VALID");
  });

  it("invalid, malformed and unknown references all get the same 404 body (no enumeration signal)", async () => {
    const bodies: string[] = [];
    for (const r of ["x", "a".repeat(24), "A".repeat(24), "0000-0000-0000-0000", "../../etc/passwd", "%00", v1.id.slice(0, 24)]) {
      const x = await call(t, "GET", `/public/verify/ref/${encodeURIComponent(r)}`);
      assert.equal(x.status, 404, r); bodies.push(JSON.stringify(x.body));
    }
    assert.equal(new Set(bodies).size, 1, bodies.join(" | "));
    assert.match(bodies[0]!, /VERIFICATION_NOT_FOUND/);
    assert.equal((await call(t, "POST", `/public/verify/ref/${"a".repeat(24)}/document`, { body: { sha256: "ab".repeat(32) } })).status, 404);
  });

  it("tamper check: the exact PDF matches; a one-byte change, a wrong hash and malformed input do not", async () => {
    const pdf = (await call(t, "GET", `/reports/${v1.id}/pdf`, { token: T().RECEPTION })).raw;
    const ok = await call(t, "POST", `/public/verify/ref/${v1.verification.ref}/document`, { body: { sha256: sha(pdf) } });
    assert.equal(ok.body.documentMatches, true); assert.equal(ok.body.status, "VALID");
    const forged = Buffer.from(pdf); forged[forged.length - 20] = forged[forged.length - 20]! ^ 0xff;
    const bad = await call(t, "POST", `/public/verify/ref/${v1.verification.ref}/document`, { body: { sha256: sha(forged) } });
    assert.equal(bad.body.documentMatches, false);
    assert.equal((await call(t, "POST", `/public/verify/ref/${v1.verification.ref}/document`, { body: { sha256: sha(pdf).toUpperCase() } })).body.documentMatches, true, "case-insensitive hex");
    assert.equal((await call(t, "POST", `/public/verify/ref/${v1.verification.ref}/document`, { body: { sha256: "nothex" } })).status, 400);
    assert.equal((await call(t, "POST", `/public/verify/ref/${v1.verification.ref}/document`, { body: { sha256: sha(pdf), extra: 1 } })).status, 400, "strict body");
  });

  it("a copied QR works only for that version: a second report has its own ref; attestation tampering and a rotated key are detected, retired keys keep working", async () => {
    const f2 = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED", "PATIENT_LINK_OTP"], patient: { ...PATIENT, fullName: "Second Synthetic", phone: "+201000008802" } });
    const r2 = await releaseOrder(t, lab, f2, { values: { GLU: 88 } });
    const ver2 = await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: r2.reportId } });
    assert.notEqual(ver2.ref, v1.verification.ref);
    const second = await call(t, "GET", `/public/verify/ref/${ver2.ref}`);
    assert.equal(second.body.status, "VALID");
    // the database refuses to change the sealed columns
    await assert.rejects(t.prisma.reportVerification.update({ where: { id: ver2.id }, data: { attestation: "0".repeat(64) } }), /immutable/);
    await assert.rejects(t.prisma.reportVerification.delete({ where: { id: ver2.id } }), /never deleted/);
    // a key that is not the one that sealed it: INTEGRITY_FAILED, never VALID
    const saved = { k: process.env.REPORT_ATTESTATION_KEY, kid: process.env.REPORT_ATTESTATION_KID, old: process.env.REPORT_ATTESTATION_OLD_KEYS };
    try {
      process.env.REPORT_ATTESTATION_KEY = "rotated-key-0123456789abcdef0123456789"; process.env.REPORT_ATTESTATION_KID = "dev"; // same kid, different key = tampering signal
      assert.equal((await call(t, "GET", `/public/verify/ref/${ver2.ref}`)).body.status, "INTEGRITY_FAILED");
      // proper rotation: new kid, old key kept in the keyring -> still verifies
      process.env.REPORT_ATTESTATION_KID = "k2"; process.env.REPORT_ATTESTATION_OLD_KEYS = "dev:dev-only-report-attestation-key-not-for-production";
      const rot = await call(t, "GET", `/public/verify/ref/${ver2.ref}`);
      assert.equal(rot.body.status, "VALID"); assert.equal(rot.body.integrity, "ATTESTATION_OK");
      // old key removed from the keyring: reported as unverifiable, not as verified
      delete process.env.REPORT_ATTESTATION_OLD_KEYS;
      const gone = await call(t, "GET", `/public/verify/ref/${ver2.ref}`);
      assert.equal(gone.body.integrity, "KEY_UNAVAILABLE");
    } finally {
      for (const [k, v] of [["REPORT_ATTESTATION_KEY", saved.k], ["REPORT_ATTESTATION_KID", saved.kid], ["REPORT_ATTESTATION_OLD_KEYS", saved.old]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    assert.equal((await call(t, "GET", `/public/verify/ref/${ver2.ref}`)).body.integrity, "ATTESTATION_OK", "restored");
  });

  it("without an attestation key (production without the secret) a new report is HASH_ONLY and is never shown as attested", async () => {
    const prevEnv = process.env.NODE_ENV;
    const f3 = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED"], patient: { ...PATIENT, fullName: "Third Synthetic", phone: "+201000008803" } });
    await toProcessing(t, lab, f3); await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    await enterAndTechValidate(t, lab, f3.orderId, { ...NORMAL, GLU: 91 });
    await call(t, "POST", `/orders/${f3.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    process.env.NODE_ENV = "production";
    // only the configuration is switched to production; the call goes straight to the service (the HTTP auth layer behaves differently in production)
    const signatory = { staffId: lab.staff.AUTHORIZED_SIGNATORY.id, orgId: lab.orgId, role: "AUTHORIZED_SIGNATORY" as const, displayName: "Signatory", labIds: [lab.labId], marketCode: "EG", edition: "PRO" as const, signatoryLicenceNo: "LIC-TEST" };
    let signed: any;
    try { signed = await t.app.get(ReportsService).sign(signatory, f3.orderId); } finally { process.env.NODE_ENV = prevEnv; }
    assert.equal(signed.verification.assurance, "HASH_ONLY");
    const pub = await call(t, "GET", `/public/verify/ref/${signed.verification.ref}`);
    assert.deepEqual([pub.body.assurance, pub.body.integrity, pub.body.status], ["HASH_ONLY", "NOT_ATTESTED", "VALID"]);
  });

  it("amendment: the old version answers SUPERSEDED (still genuine), the new one VALID; the old PDF and hash are unchanged", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED", "PATIENT_LINK_OTP"], patient: { ...PATIENT, fullName: "Amend Synthetic", phone: "+201000008804" } });
    const r = await releaseOrder(t, lab, f, { values: { GLU: 90 } });
    const first = await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: r.reportId } });
    const rel = (await call(t, "GET", `/orders/${f.orderId}/results`, { token: T().TECHNOLOGIST })).body[0];
    const cor = await call(t, "POST", `/results/${rel.id}/correct`, { token: T().TECHNOLOGIST, body: { value: 99, reason: "transcription error in entry" } });
    assert.equal(cor.status, 201, JSON.stringify(cor.body));
    await call(t, "POST", `/results/${cor.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 99 } });
    await call(t, "POST", `/results/${cor.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
    await call(t, "POST", `/results/${cor.body.id}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY });
    const v2 = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(v2.status, 201, JSON.stringify(v2.body));
    const old = await call(t, "GET", `/public/verify/ref/${first.ref}`);
    assert.deepEqual([old.body.status, old.body.valid, old.body.superseded, old.body.latestVersion], ["SUPERSEDED", true, true, 2]);
    assert.equal((await call(t, "GET", `/public/verify/ref/${v2.body.verification.ref}`)).body.status, "VALID");
    assert.equal((await t.prisma.reportVersion.findUniqueOrThrow({ where: { id: r.reportId } })).version, 1);
  });

  it("legacy versions (signed before ADR-064): the old id route still answers, is labelled LEGACY_UNATTESTED, never attested; revoking one also revokes its old QR", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Legacy Synthetic", phone: "+201000008805" } });
    const id = `rep_${randomBytes(12).toString("hex")}`; // same shape as a pre-ADR-064 id
    await t.prisma.reportVersion.create({ data: { id, orgId: lab.orgId, orderId: f.orderId, version: 1, signedBy: "legacy", signedAt: new Date("2026-01-01T00:00:00Z"), contentHash: "c".repeat(64), storageKey: "reports/legacy/none.pdf" } });
    const l = await call(t, "GET", `/public/verify/${id}`);
    assert.equal(l.status, 200);
    assert.deepEqual([l.body.legacy, l.body.assurance, l.body.integrity, l.body.status, l.body.valid], [true, "LEGACY_UNATTESTED", "NOT_ATTESTED", "VALID", true]);
    assert.ok(!/contentHash/i.test(JSON.stringify(l.body)));
    assert.equal((await call(t, "GET", "/public/verify/rep_nope")).status, 404);
    const vf = await call(t, "GET", `/reports/${id}/verification`, { token: T().RECEPTION });
    assert.deepEqual([vf.body.legacy, vf.body.ref, vf.body.assurance], [true, null, "LEGACY_UNATTESTED"]);
    const rv = await call(t, "POST", `/reports/${id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "issued against the wrong patient record" } });
    assert.equal(rv.status, 201, JSON.stringify(rv.body));
    const after = await call(t, "GET", `/public/verify/${id}`);
    assert.deepEqual([after.body.status, after.body.valid, after.body.legacy], ["REVOKED", false, false]);
    assert.equal((await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: id } })).assurance, "HASH_ONLY", "a legacy report is never upgraded to attested");
  });

  it("revocation: signatory only, reason required, audited; public answers REVOKED, patient links die, release and delivery refuse; the PDF and version stay; cannot be undone", async () => {
    const link = secureLink.split("/r/")[1]!;
    assert.equal((await call(t, "GET", `/public/reports/${link}`)).status, 200, "link works before");
    assert.equal((await call(t, "POST", `/reports/${v1.id}/revoke`, { token: T().RECEPTION, body: { reason: "wrong patient attached to this order" } })).status, 403);
    assert.equal((await call(t, "POST", `/reports/${v1.id}/revoke`, { token: T().TECHNOLOGIST, body: { reason: "wrong patient attached to this order" } })).status, 403);
    assert.equal((await call(t, "POST", `/reports/${v1.id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "short" } })).status, 400);
    assert.equal((await call(t, "POST", `/reports/${v1.id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "long enough reason", x: 1 } })).status, 400, "strict body");
    const other = await makeLab(t);
    assert.equal((await call(t, "POST", `/reports/${v1.id}/revoke`, { token: other.tokens.AUTHORIZED_SIGNATORY, body: { reason: "cross tenant attempt here" } })).status, 404);
    assert.equal((await call(t, "GET", `/public/verify/ref/${v1.verification.ref}`)).body.status, "VALID", "failed attempts changed nothing");

    const ok = await call(t, "POST", `/reports/${v1.id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "wrong patient attached to this order" } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.ok(ok.body.revokedAt);
    const pub = await call(t, "GET", `/public/verify/ref/${v1.verification.ref}`);
    assert.deepEqual([pub.body.status, pub.body.valid, pub.body.authentic], ["REVOKED", false, false]);
    assert.ok(!JSON.stringify(pub.body).includes("wrong patient"), "the internal reason is not public");
    assert.equal((await call(t, "GET", `/public/verify/${v1.id}`)).body.status, "REVOKED", "legacy route agrees");
    assert.equal((await call(t, "GET", `/public/reports/${link}`)).status, 404, "patient link is dead");
    assert.equal((await call(t, "POST", `/reports/${v1.id}/release`, { token: T().RECEPTION, body: { channels: ["PRINTED"] } })).body.code, "REPORT_REVOKED");
    assert.equal((await call(t, "POST", `/reports/${v1.id}/deliver`, { token: T().RECEPTION, body: { recipient: "PATIENT", channels: ["EMAIL"] } })).body.code, "REPORT_REVOKED");
    assert.equal((await call(t, "POST", `/reports/${v1.id}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "revoking a second time" } })).body.code, "ALREADY_REVOKED");
    assert.equal((await call(t, "GET", `/reports/${v1.id}/pdf`, { token: T().RECEPTION })).raw.subarray(0, 5).toString(), "%PDF-", "the signed document is kept");
    await assert.rejects(t.prisma.reportVerification.update({ where: { reportVersionId: v1.id }, data: { revokedAt: null, revokedBy: null, revokedReason: null } }), /cannot be changed or reinstated/);
    const q = (await call(t, "GET", "/release-queue", { token: T().RECEPTION })).body;
    assert.ok(!q.signedNotReleased.some((x: any) => x.reportId === v1.id));
    const audit = await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "report.revoke", entityId: v1.id } });
    assert.ok(audit); assert.ok(!JSON.stringify(audit.meta).includes("wrong patient"), "reason text is not copied into the audit meta; it lives on the verification row");
    // the tamper check on a revoked report still says so
    const chk = await call(t, "POST", `/public/verify/ref/${v1.verification.ref}/document`, { body: { sha256: "ab".repeat(32) } });
    assert.equal(chk.body.status, "REVOKED");
    void orderId;
  });

  it("public verification is throttled per caller and the throttle key carries no reference", async () => {
    await clearThrottle();
    const prev = process.env.REPORT_VERIFY_RATE_PER_MINUTE;
    process.env.REPORT_VERIFY_RATE_PER_MINUTE = "3";
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await call(t, "GET", `/public/verify/ref/${"b".repeat(24)}`)).status);
      assert.deepEqual(codes, [404, 404, 404, 429, 429]);
      const keys = await t.prisma.$queryRawUnsafe<{ key: string }[]>(`SELECT "key" FROM "RateLimitBucket" WHERE "key" LIKE 'report-verify:%'`);
      assert.ok(keys.length >= 1 && keys.every((k) => !k.key.includes("bbbb")));
    } finally { if (prev === undefined) delete process.env.REPORT_VERIFY_RATE_PER_MINUTE; else process.env.REPORT_VERIFY_RATE_PER_MINUTE = prev; await clearThrottle(); }
  });
});
