import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";

/**
 * G01 S08 rows: corrected released report, affected recipients and correction status recorded, original report preserved, unauthorised technician approval.
 * Real Postgres (private database), synthetic data only, mock providers.
 */
describe("G01 S08 corrected report: recipients, status, original preserved, unauthorised approval", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  const st: { orderId?: string; v1?: string; v2?: string; hash1?: string } = {};
  const corrections = async () => (await call(t, "GET", `/orders/${st.orderId}/corrections`, { token: T().SUPERVISOR })).body as { status: string; correctedVersion: number; recipients: { recipientType: string; channel: string; status: string }[] }[];
  const view = (c: { recipients: { recipientType: string; channel: string; status: string }[] }) => Object.fromEntries(c.recipients.map((r) => [`${r.recipientType}|${r.channel}`, r.status]));

  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("unauthorised approval: a technologist cannot medical-validate or sign, reception cannot technically validate, and nothing is released", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    st.orderId = f.orderId;
    await toProcessing(t, lab, f);
    await qcPass(t, lab, lab.instruments.bench, Object.keys(NORMAL));
    const ids = await enterAndTechValidate(t, lab, f.orderId, { ...NORMAL, GLU: 140 });
    assert.equal((await call(t, "POST", `/results/${ids[0]}/medical-validate`, { token: T().TECHNOLOGIST })).status, 403);
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().TECHNOLOGIST })).status, 403);
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().RECEPTION })).status, 403);
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/reports`, { token: T().TECHNOLOGIST })).status, 403, "a technologist cannot sign a report");
    assert.equal((await call(t, "POST", `/results/${ids[0]}/tech-validate`, { token: T().RECEPTION, body: {} })).status, 403);
    assert.equal(await t.prisma.reportVersion.count({ where: { orderId: f.orderId } }), 0, "nothing was signed");
    assert.equal(await t.prisma.result.count({ where: { orderItem: { orderId: f.orderId }, status: "RELEASED" } }), 0, "nothing was released");
    assert.equal((await call(t, "POST", `/orders/${f.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
  });

  it("version 1 goes to the patient link, the clinic import and a WhatsApp delivery; a first version has no correction record", async () => {
    const s1 = await call(t, "POST", `/orders/${st.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(s1.status, 201, JSON.stringify(s1.body));
    st.v1 = s1.body.id; st.hash1 = s1.body.contentHash;
    const rel = await call(t, "POST", `/reports/${st.v1}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    const d = await call(t, "POST", `/reports/${st.v1}/deliver`, { token: T().RECEPTION, body: { recipient: "PATIENT", channels: ["WHATSAPP"] } });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    assert.deepEqual(await corrections(), []);
  });

  it("a correction opens a record listing every affected recipient as PENDING until version 2 is released", async () => {
    const released = (await call(t, "GET", `/orders/${st.orderId}/results`, { token: T().TECHNOLOGIST })).body.find((r: { status: string; valueNumeric?: number; value?: number }) => r.status === "RELEASED" && Number(r.valueNumeric ?? r.value) === 140);
    const c = await call(t, "POST", `/results/${released.id}/correct`, { token: T().TECHNOLOGIST, body: { value: 104, reason: "transcription error in entry" } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    await call(t, "POST", `/results/${c.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 104 } });
    await call(t, "POST", `/results/${c.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
    assert.equal((await call(t, "POST", `/results/${c.body.id}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const s2 = await call(t, "POST", `/orders/${st.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(s2.status, 201, JSON.stringify(s2.body));
    st.v2 = s2.body.id;
    const [c2, ...rest] = await corrections();
    assert.equal(rest.length, 0);
    assert.deepEqual([c2!.correctedVersion, c2!.status], [2, "PENDING_RELEASE"]);
    assert.deepEqual(view(c2!), { "PATIENT|WHATSAPP": "PENDING", "REFERRING_DOCTOR|WHATSAPP": "PENDING", "RELEASE_CHANNEL|KIORLY_CLINIC_IMPORT": "PENDING", "RELEASE_CHANNEL|PATIENT_LINK_OTP": "PENDING" });
  });

  it("releasing version 2 on one channel makes the correction RELEASED_PARTIAL; each remaining recipient flips as it is reached; the last one completes it", async () => {
    assert.equal((await call(t, "POST", `/reports/${st.v2}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } })).status, 201);
    let [c] = await corrections();
    assert.equal(c!.status, "RELEASED_PARTIAL");
    assert.deepEqual(view(c!), { "PATIENT|WHATSAPP": "PENDING", "REFERRING_DOCTOR|WHATSAPP": "NOTIFIED", "RELEASE_CHANNEL|KIORLY_CLINIC_IMPORT": "PENDING", "RELEASE_CHANNEL|PATIENT_LINK_OTP": "NOTIFIED" });
    assert.equal((await call(t, "POST", `/reports/${st.v2}/release`, { token: T().RECEPTION, body: { channels: ["PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT"] } })).status, 201);
    [c] = await corrections();
    assert.equal(c!.status, "RELEASED_PARTIAL", "the patient WhatsApp delivery of the correction is still missing");
    assert.equal((await call(t, "POST", `/reports/${st.v2}/deliver`, { token: T().RECEPTION, body: { recipient: "PATIENT", channels: ["WHATSAPP"] } })).status, 201);
    [c] = await corrections();
    assert.equal(c!.status, "COMPLETE");
    assert.ok(c!.recipients.every((r) => r.status === "NOTIFIED"));
    const row = await t.prisma.reportCorrection.findFirstOrThrow({ where: { orderId: st.orderId } });
    assert.ok(row.releasedAt && row.completedAt);
  });

  it("the original report is preserved: version 1 row, hash and stored document are unchanged, verification says SUPERSEDED, corrections are scoped to the lab", async () => {
    const v1 = await t.prisma.reportVersion.findUniqueOrThrow({ where: { id: st.v1! } });
    assert.equal(v1.contentHash, st.hash1);
    assert.equal(v1.correctionReason, null);
    const ref1 = (await t.prisma.reportVerification.findUniqueOrThrow({ where: { reportVersionId: st.v1! } })).ref;
    assert.equal((await call(t, "GET", `/public/verify/ref/${ref1}`)).body.status, "SUPERSEDED");
    const other = await makeLab(t);
    assert.equal((await call(t, "GET", `/orders/${st.orderId}/corrections`, { token: other.tokens.SUPERVISOR })).status, 404);
    assert.equal((await call(t, "GET", `/orders/${st.orderId}/corrections`, { token: T().PHLEBOTOMIST })).status, 403, "reports.read only");
  });
});
