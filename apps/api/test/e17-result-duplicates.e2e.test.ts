// E17 Diagnostic results (Phase 0 estimate-engine test pass): duplicate signing and release of one report under parallel requests, real Postgres, real HTTP.
// Properties: 6 parallel "sign report" calls for one validated order create exactly one report version; 6 parallel releases of that report on one channel
// create one release record; nothing leaks across laboratories.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";

describe("E17 report signing and release are idempotent under parallel requests", () => {
  let t: TestApp, lab: Lab, other: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => { await t.close(); });
  const T = () => lab.tokens;

  async function validatedOrder() {
    const f = await makeOrder(t, lab, ["GLU"], { consentChannels: ["PRINTED", "PATIENT_LINK_OTP"] });
    await toProcessing(t, lab, f); await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    await enterAndTechValidate(t, lab, f.orderId, { ...NORMAL, GLU: 90 });
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    return f;
  }

  it("parallel signing creates exactly one report version", async () => {
    const f = await validatedOrder();
    const res = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY })));
    const versions = await t.prisma.reportVersion.count({ where: { orderId: f.orderId } });
    assert.equal(versions, 1, `${versions} report versions; statuses ${res.map((r) => r.status).join(",")}`);
    assert.ok(res.every((r) => r.status < 500), `server errors: ${res.map((r) => r.status).join(",")}`);
  });

  it("parallel release of one report on one channel creates one release", async () => {
    const f = await validatedOrder();
    const signed = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    const res = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", `/reports/${signed.body.id}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } })));
    assert.ok(res.every((r) => r.status < 500), `server errors: ${res.map((r) => r.status).join(",")}`);
    const releases = await t.prisma.releaseRecord.count({ where: { reportVersionId: signed.body.id, channel: "PATIENT_LINK_OTP" } });
    assert.equal(releases, 1, `${releases} release rows from ${res.filter((r) => r.status === 201).length} accepted requests`);
  });

  it("another laboratory cannot sign, release or read this laboratory's report", async () => {
    const f = await validatedOrder();
    const signed = await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    const o = other.tokens;
    for (const [m, p] of [["POST", `/orders/${f.orderId}/reports`], ["GET", `/reports/${signed.body.id}/pdf`], ["POST", `/reports/${signed.body.id}/release`], ["GET", `/orders/${f.orderId}/reports`]] as const) {
      assert.equal((await call(t, m, p, { token: o.AUTHORIZED_SIGNATORY, body: m === "POST" ? { channels: ["PRINTED"] } : undefined })).status, 404, `${m} ${p}`);
    }
  });
});
