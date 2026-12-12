import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateEvent } from "@kiorly/contracts";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/**
 * G-P1-07 (Lab adoption of the patient identity events, contracts 1.37.0): a merge a person decided in the Lab registry publishes PatientIdentityMerged,
 * opaque ids only, through the transactional outbox, ONLY with `lab.identity_events` on (launch-locked: PDPL counsel and a consumer are the gate).
 * OFF by default. Nothing about the merge itself changes. Synthetic data, private database.
 */
describe("G-P1-07 Lab PatientIdentityMerged behind lab.identity_events", () => {
  let t: TestApp, lab: Lab;
  let n = 0;
  const flagOn = () => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.identity_events", launchLocked: true, gateSatisfied: true }] } as never);
  const pair = async () => {
    const k = ++n;
    const a = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: `Identity Synthetic ${k}`, sex: "F", dateOfBirth: "1972-02-02", phone: `+20155500${String(1000 + k)}` } })).body;
    const b = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: `identity  synthetic ${k}`, sex: "F", dateOfBirth: "1972-02-02", phone: `+20155501${String(1000 + k)}` } })).body;
    return { a, b };
  };
  const merge = (src: string, dst: string) => call(t, "POST", `/patients/${src}/merge`, { token: lab.tokens.SUPERVISOR, body: { targetId: dst } });
  const rows = () => t.prisma.outboxEvent.findMany({ where: { orgId: lab.orgId, type: "PatientIdentityMerged" } });

  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });
  beforeEach(() => t.flags.setSnapshot(null));

  it("OFF by default (launch-locked): the merge works as before and publishes nothing", async () => {
    const { a, b } = await pair();
    assert.equal(t.flags.isEnabled("lab.identity_events", { orgId: lab.orgId }), false);
    assert.equal((await merge(b.id, a.id)).status, 201);
    assert.equal((await rows()).length, 0);
  });

  it("ON: one contract-valid PatientIdentityMerged per merge, in the merge's transaction, opaque ids only, deterministic id", async () => {
    flagOn();
    const { a, b } = await pair();
    await makeOrder(t, lab, ["GLU"], { patientId: b.id, patient: undefined });
    assert.equal((await merge(b.id, a.id)).status, 201);
    const rs = await rows();
    assert.equal(rs.length, 1);
    const env = rs[0]!.payload as any;
    assert.equal(validateEvent("PatientIdentityMerged", env).valid, true, JSON.stringify(validateEvent("PatientIdentityMerged", env)));
    assert.deepEqual([env.data.survivorPatientId, env.data.mergedPatientId, env.data.tenantId, env.aggregateId], [a.id, b.id, lab.orgId, a.id]);
    assert.equal(rs[0]!.id, `evt_patmerge_${b.id}`);
    assert.ok(!/Identity Synthetic|identity  synthetic|1972-02-02|\+2015550/.test(JSON.stringify(env)), "no identity data");
    // a refused merge (already merged) publishes nothing more
    assert.equal((await merge(b.id, a.id)).status, 409);
    assert.equal((await rows()).length, 1);
  });

  it("ON: a merge refused for conflicting national ids publishes nothing; a standalone laboratory publishes nothing", async () => {
    flagOn();
    const k = ++n;
    const a = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: `Conflict Synthetic ${k}`, sex: "F", dateOfBirth: "1975-05-05", nationalId: "27505050100111" } })).body;
    const b = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: `Conflict Synthetic ${k}`, sex: "F", dateOfBirth: "1975-05-05", nationalId: "27505050100222" } })).body;
    const before = (await rows()).length;
    assert.equal((await merge(b.id, a.id)).body.code, "MERGE_NATIONAL_ID_CONFLICT");
    assert.equal((await rows()).length, before);
    const solo = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: solo.orgId }, data: { integrationMode: "STANDALONE" } });
    const x = (await call(t, "POST", "/patients", { token: solo.tokens.RECEPTION, body: { fullName: "Solo Synthetic", sex: "F", dateOfBirth: "1980-08-08" } })).body;
    const y = (await call(t, "POST", "/patients", { token: solo.tokens.RECEPTION, body: { fullName: "solo synthetic", sex: "F", dateOfBirth: "1980-08-08" } })).body;
    assert.equal((await call(t, "POST", `/patients/${y.id}/merge`, { token: solo.tokens.SUPERVISOR, body: { targetId: x.id } })).status, 201);
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: solo.orgId, type: "PatientIdentityMerged" } }), 0);
  });
});
