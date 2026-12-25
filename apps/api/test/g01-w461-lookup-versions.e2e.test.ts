import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";

/**
 * G01 S08 R035 (lookup: versions). The accession lookup shows every report version with its correction reason and a revoked flag, and the original version
 * stays visible after a correction. Real Postgres (private database), synthetic data only, mock providers.
 */
describe("G01 S08 R035 accession lookup report versions: correction reason and revoked flag", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  const st: { orderId?: string; acc?: string; v1?: string; v2?: string } = {};
  const lookup = (token = T().SUPERVISOR) => call(t, "GET", `/specimens/lookup/${encodeURIComponent(st.acc!)}`, { token });
  const versions = async () => (await lookup()).body.reports.versions as { version: number; correctionReason: string | null; revoked: boolean; current: boolean; signedBy: string }[];

  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("a first version has no correction reason and is not revoked", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    st.orderId = f.orderId;
    await toProcessing(t, lab, f);
    st.acc = (await t.prisma.specimen.findUniqueOrThrow({ where: { id: f.specimens[0]!.id } })).accessionNumber;
    await qcPass(t, lab, lab.instruments.bench, Object.keys(NORMAL));
    await enterAndTechValidate(t, lab, f.orderId, { ...NORMAL, GLU: 140 });
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const s1 = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(s1.status, 201, JSON.stringify(s1.body)); st.v1 = s1.body.id;
    assert.equal((await call(t, "POST", `/reports/${st.v1}/release`, { token: T().RECEPTION, body: { channels: ["PRINTED"] } })).status, 201);
    const v = await versions();
    assert.deepEqual(v.map((x) => [x.version, x.correctionReason, x.revoked, x.current]), [[1, null, false, true]]);
  });

  it("after a correction the lookup lists both versions: the original untouched, the corrected one carrying the recorded reason", async () => {
    const released = (await call(t, "GET", `/orders/${st.orderId}/results`, { token: T().TECHNOLOGIST })).body.find((r: { status: string; valueNumeric?: number; value?: number }) => r.status === "RELEASED" && Number(r.valueNumeric ?? r.value) === 140);
    const c = await call(t, "POST", `/results/${released.id}/correct`, { token: T().TECHNOLOGIST, body: { value: 104, reason: "transcription error in entry" } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    await call(t, "POST", `/results/${c.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 104 } });
    await call(t, "POST", `/results/${c.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
    assert.equal((await call(t, "POST", `/results/${c.body.id}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const s2 = await call(t, "POST", `/orders/${st.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(s2.status, 201, JSON.stringify(s2.body)); st.v2 = s2.body.id;
    const v = await versions();
    assert.deepEqual(v.map((x) => [x.version, x.correctionReason, x.revoked, x.current]), [[1, null, false, false], [2, "transcription error in entry", false, true]]);
  });

  it("revoking the corrected version shows the flag on that version only, and the reason text of the revocation stays out of the lookup", async () => {
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: "SINGLE_SIGNATORY" } });
    const r = await call(t, "POST", `/reports/${st.v2}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "wrong document was attached", reasonCode: "WRONG_DOCUMENT" } });
    await call(t, "PUT", "/settings", { token: T().OWNER, body: { reportRevokeApproval: null } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, "REVOKED");
    const v = await versions();
    assert.deepEqual(v.map((x) => [x.version, x.revoked]), [[1, false], [2, true]]);
    assert.equal(JSON.stringify((await lookup()).body).includes("wrong document was attached"), false);
  });

  it("a role without report access gets no version list at all", async () => {
    assert.equal((await lookup(T().PHLEBOTOMIST)).body.reports, null);
  });
});
