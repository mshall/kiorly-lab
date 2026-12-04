import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, releaseOrder, toProcessing } from "./helpers/app";
import { CredentialsService } from "../src/modules/credentials/credentials.service";

/**
 * OB-27 staff credential register and OB-28 credential events, end to end on a private database. lab.credential_register and lab.credential_events are
 * launch-locked and OFF: with them off the Lab works exactly as before. On: maker-checker verification (API and database), each regulated act gated on its
 * own credential (a lapsed credential restricts only what it backs), release held when the report's signatory no longer holds a licence, reminders at
 * 90/60/30/14/7/0 days raised once, and ProviderCredentialStatusChanged in the outbox (contract-validated at enqueue) with no names or licence numbers.
 */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const EVT = "ProviderCredentialStatusChanged";

describe("OB-27/28 Lab staff credential register", () => {
  let t: TestApp, lab: Lab, other: Lab, svc: CredentialsService;
  let seq = 0;
  const flags = (...keys: string[]) => t.flags.setSnapshot({ product: "kiorly-lab", version: ++seq, generatedAt: new Date().toISOString(), flags: keys.map((key) => ({ key, launchLocked: true, gateSatisfied: true })) } as never);
  const registerOn = () => flags("lab.credential_register");
  const allOn = () => flags("lab.credential_register", "lab.credential_events");
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); svc = t.app.get(CredentialsService); });
  afterEach(() => t.flags.setSnapshot(null));
  after(async () => { t.flags.setSnapshot(null); await t.close(); });

  const staff = (l: Lab, role: keyof Lab["staff"]) => l.staff[role]!.id;
  const register = (l: Lab, by: keyof Lab["tokens"], who: keyof Lab["staff"], body: Record<string, unknown>) => call(t, "POST", `/credentials/staff/${staff(l, who)}`, { token: l.tokens[by], body });
  const licence = (extra: Record<string, unknown> = {}) => ({ kind: "PROFESSIONAL_LICENCE", issuer: "Ministry of Health (synthetic)", number: `LIC-${++seq}`, issuedOn: day(-400), expiresOn: day(300), ...extra });
  const registration = (extra: Record<string, unknown> = {}) => ({ kind: "SYNDICATE_REGISTRATION", issuer: "Syndicate of Scientific Professions (synthetic)", number: `REG-${++seq}`, expiresOn: day(300), ...extra });
  /** Entered by OWNER, verified by BRANCH_MANAGER (two different admins). */
  const verified = async (l: Lab, who: keyof Lab["staff"], body: Record<string, unknown>) => {
    const r = await register(l, "OWNER", who, body); assert.equal(r.status, 201, JSON.stringify(r.body));
    const v = await call(t, "POST", `/credentials/${r.body.id}/verify`, { token: l.tokens.BRANCH_MANAGER }); assert.equal(v.status, 201, JSON.stringify(v.body));
    return r.body.id as string;
  };

  it("OFF (default): the register answers 403 FEATURE_DISABLED and the whole release path works exactly as before, with no credential anywhere", async () => {
    const r = await call(t, "GET", "/credentials", { token: lab.tokens.OWNER });
    assert.deepEqual([r.status, r.body.code], [403, "FEATURE_DISABLED"]);
    await releaseOrder(t, lab, await makeOrder(t, lab, ["GLU"]));
    assert.equal(await t.prisma.staffCredential.count({ where: { orgId: lab.orgId } }), 0);
  });

  it("maker-checker: the admin who entered it cannot verify it, nobody verifies their own, two checkers racing decide once, and the database refuses it too", async () => {
    registerOn();
    const a = await register(lab, "OWNER", "AUTHORIZED_SIGNATORY", licence());
    assert.equal(a.status, 201, JSON.stringify(a.body)); assert.equal(a.body.status, "UNVERIFIED");
    assert.equal((await call(t, "POST", `/credentials/${a.body.id}/verify`, { token: lab.tokens.OWNER })).body.code, "MAKER_CHECKER");
    assert.equal((await call(t, "POST", `/credentials/${a.body.id}/verify`, { token: lab.tokens.TECHNOLOGIST })).status, 403, "staff.manage only");
    const own = await register(lab, "OWNER", "LAB_DIRECTOR", licence());
    assert.equal((await call(t, "POST", `/credentials/${own.body.id}/verify`, { token: lab.tokens.LAB_DIRECTOR })).body.code, "SELF_VERIFICATION");
    // two different checkers at once: exactly one decision
    const race = await Promise.all([call(t, "POST", `/credentials/${a.body.id}/verify`, { token: lab.tokens.BRANCH_MANAGER }), call(t, "POST", `/credentials/${a.body.id}/reject`, { token: lab.tokens.LAB_DIRECTOR, body: { reason: "number does not match the register" } })]);
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 409], JSON.stringify(race.map((r) => r.body)));
    const row = await t.prisma.staffCredential.findUniqueOrThrow({ where: { id: a.body.id } });
    assert.ok(row.status === "VERIFIED" || row.status === "REJECTED");
    // the database refuses a verifier who entered it or holds it
    const raw = await t.prisma.staffCredential.create({ data: { orgId: lab.orgId, staffId: staff(lab, "TECHNOLOGIST"), kind: "SYNDICATE_REGISTRATION", issuer: "x", number: "x", enteredBy: staff(lab, "OWNER") } });
    await assert.rejects(t.prisma.staffCredential.update({ where: { id: raw.id }, data: { status: "VERIFIED", verifiedBy: staff(lab, "OWNER") } }), /StaffCredential_checker_check/);
    await assert.rejects(t.prisma.staffCredential.update({ where: { id: raw.id }, data: { status: "VERIFIED", verifiedBy: staff(lab, "TECHNOLOGIST") } }), /StaffCredential_checker_check/);
    // an expired document is never verified; bad dates are refused
    const old = await register(lab, "OWNER", "TECHNOLOGIST", registration({ expiresOn: day(-1) }));
    assert.equal((await call(t, "POST", `/credentials/${old.body.id}/verify`, { token: lab.tokens.BRANCH_MANAGER })).body.code, "CREDENTIAL_NOT_VERIFIABLE");
    assert.equal((await register(lab, "OWNER", "TECHNOLOGIST", registration({ expiresOn: "2027-02-30x" }))).status, 400);
    // another organisation sees and touches nothing
    assert.equal((await call(t, "POST", `/credentials/${old.body.id}/verify`, { token: other.tokens.BRANCH_MANAGER })).status, 404);
    assert.equal(((await call(t, "GET", "/credentials", { token: other.tokens.OWNER })).body as unknown[]).length, 0);
    assert.equal((await call(t, "POST", `/credentials/staff/${staff(lab, "TECHNOLOGIST")}`, { token: other.tokens.OWNER, body: registration() })).status, 404, "another lab's staff member");
  });

  it("ON: every regulated act needs its own credential; a lapsed registration stops technical validation and nothing else", async () => {
    const l = await makeLab(t);
    registerOn();
    const f = await makeOrder(t, l, ["GLU"]); await toProcessing(t, l, f); await qcPass(t, l, l.instruments.bench, Object.keys(NORMAL));
    // no credential yet: technical validation is held (CREDENTIAL_REQUIRED), result entry is not a regulated act
    await assert.rejects(() => enterAndTechValidate(t, l, f.orderId, NORMAL), /tech validate GLU: 403 .*CREDENTIAL_REQUIRED/);
    // an expired registration (verified while valid, then lapsed) restricts technical validation only
    await t.prisma.staffCredential.create({ data: { orgId: l.orgId, staffId: staff(l, "TECHNOLOGIST"), kind: "SYNDICATE_REGISTRATION", issuer: "x", number: "R-OLD", expiresOn: day(-2), status: "VERIFIED", enteredBy: staff(l, "OWNER"), verifiedBy: staff(l, "BRANCH_MANAGER"), verifiedAt: new Date() } });
    const mine = await call(t, "GET", "/credentials/mine", { token: l.tokens.TECHNOLOGIST });
    assert.deepEqual(mine.body.restricted.map((r: { capability: string }) => r.capability), ["report.release", "report.sign", "result.medical_validate", "result.technical_validate"]);
    await verified(l, "TECHNOLOGIST", registration());
    assert.deepEqual((await call(t, "GET", "/credentials/mine", { token: l.tokens.TECHNOLOGIST })).body.allowed, ["result.technical_validate"], "the renewal restores exactly what it backs");
    const results = await call(t, "GET", `/orders/${f.orderId}`, { token: l.tokens.TECHNOLOGIST });
    assert.equal(results.status, 200);
    const pending = await t.prisma.result.findMany({ where: { orgId: l.orgId, orderItem: { orderId: f.orderId }, status: "ENTERED" } });
    for (const r of pending) {
      assert.ok(r.secondEntryBy, "dual control was done before validation was held");
      const v = await call(t, "POST", `/results/${r.id}/tech-validate`, { token: l.tokens.TECHNOLOGIST, body: {} }); assert.equal(v.status, 201, JSON.stringify(v.body));
    }
    // the signatory: no licence => medical validation and sign-off are held
    const mv = await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: l.tokens.AUTHORIZED_SIGNATORY });
    assert.deepEqual([mv.status, mv.body.code, mv.body.capability], [403, "CREDENTIAL_REQUIRED", "result.medical_validate"]);
    await verified(l, "AUTHORIZED_SIGNATORY", licence());
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: l.tokens.AUTHORIZED_SIGNATORY })).status, 201);
    const signed = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: l.tokens.AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    assert.equal((await call(t, "POST", `/reports/${signed.body.id}/release`, { token: l.tokens.RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } })).status, 201, "reception releases while the signatory's licence is valid");
  });

  it("release is held when the report's signatory no longer holds a licence (revoked after signing); OFF releases as before; revoking a report is never held", async () => {
    const l = await makeLab(t);
    registerOn();
    await verified(l, "TECHNOLOGIST", registration());
    const lic = await verified(l, "AUTHORIZED_SIGNATORY", licence());
    const f = await makeOrder(t, l, ["GLU"]); await toProcessing(t, l, f); await qcPass(t, l, l.instruments.bench, Object.keys(NORMAL));
    await enterAndTechValidate(t, l, f.orderId, NORMAL);
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: l.tokens.AUTHORIZED_SIGNATORY })).status, 201);
    const signed = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: l.tokens.AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201);
    assert.equal((await call(t, "POST", `/credentials/${lic}/revoke`, { token: l.tokens.OWNER, body: { reason: "licence suspended by the regulator (synthetic)" } })).status, 201);
    const held = await call(t, "POST", `/reports/${signed.body.id}/release`, { token: l.tokens.RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } });
    assert.deepEqual([held.status, held.body.code, held.body.capability], [403, "CREDENTIAL_REQUIRED", "report.release"]);
    assert.equal(await t.prisma.result.count({ where: { orgId: l.orgId, orderItem: { orderId: f.orderId }, status: "RELEASED" } }), 0, "nothing released");
    t.flags.setSnapshot(null); // OFF: as before
    assert.equal((await call(t, "POST", `/reports/${signed.body.id}/release`, { token: l.tokens.RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } })).status, 201);
    registerOn();
    const rv = await call(t, "POST", `/reports/${signed.body.id}/revoke`, { token: l.tokens.LAB_DIRECTOR, body: { reason: "synthetic revoke while the signatory is unlicensed", reasonCode: "OTHER" } });
    assert.notEqual(rv.body?.code, "CREDENTIAL_REQUIRED", "a safety revoke is never held by a credential");
  });

  it("reminders at 90/60/30/14/7/0 days are raised once each; events (when on) carry ids, kinds, states and dates only", async () => {
    const l = await makeLab(t);
    allOn();
    const expires = day(40);
    const id = await verified(l, "AUTHORIZED_SIGNATORY", licence({ expiresOn: expires, number: "LIC-SECRET-777" }));
    const on = (n: number) => new Date(Date.parse(`${expires}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await svc.runDaily(on(-60), { orgIds: [l.orgId] })).alerts, 1); // 60-day reminder
    assert.equal((await svc.runDaily(on(-60), { orgIds: [l.orgId] })).alerts, 0, "once");
    await Promise.all([svc.runDaily(on(-14), { orgIds: [l.orgId] }), svc.runDaily(on(-14), { orgIds: [l.orgId] })]);
    assert.equal((await svc.runDaily(on(0), { orgIds: [l.orgId] })).alerts, 1); // expiry day: threshold 0
    assert.equal((await svc.runDaily(on(1), { orgIds: [l.orgId] })).alerts, 1); // then expired
    const alerts = await t.prisma.staffCredentialAlert.findMany({ where: { orgId: l.orgId }, orderBy: { threshold: "desc" } });
    assert.deepEqual(alerts.map((a) => [a.threshold, a.level]), [[60, "NOTICE"], [14, "WARNING"], [0, "WARNING"], [-1, "EXPIRED"]]);
    const events = await t.prisma.outboxEvent.findMany({ where: { orgId: l.orgId, type: EVT }, orderBy: { occurredAt: "asc" } });
    assert.deepEqual(events.map((e) => (e.payload as { data: { status: string } }).data.status), ["VERIFIED", "EXPIRING", "EXPIRING", "EXPIRING", "EXPIRED"]);
    const wire = JSON.stringify(events.map((e) => e.payload));
    for (const secret of ["LIC-SECRET-777", "Ministry of Health", "synthetic"]) assert.ok(!wire.includes(secret), `no ${secret} in the events`);
    const d = (events[0]!.payload as { data: Record<string, unknown> }).data;
    assert.deepEqual([d.evidenceId, d.subjectType, d.subjectRef, d.product, d.credentialKind, d.validUntil, d.verificationSource], [id, "PROFESSIONAL", staff(l, "AUTHORIZED_SIGNATORY"), "LAB", "PROFESSIONAL_LICENCE", expires, "HUMAN"]);
    // events OFF (register on): state changes happen, nothing leaves the Lab
    registerOn();
    const quiet = await makeLab(t);
    await verified(quiet, "TECHNOLOGIST", registration());
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: quiet.orgId, type: EVT } }), 0);
  });
});
