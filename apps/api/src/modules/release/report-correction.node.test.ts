import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { affectedRecipients, correctionStatus, recipientStatus } from "./report-correction.core";

describe("G01 S08 correction recipients and status (pure)", () => {
  const prior = { releaseChannels: ["PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT", "PATIENT_LINK_OTP"], deliveries: [{ recipientType: "PATIENT", channel: "WHATSAPP", status: "SENT" as const }, { recipientType: "REFERRER", channel: "EMAIL", status: "FAILED" as const }], anyReleased: true, hasReferringDoctor: true };

  it("affected recipients are the union of what earlier versions reached: channels, SENT deliveries (a failed one never reached anyone) and the referring doctor", () => {
    assert.deepEqual(affectedRecipients(prior).map((r) => `${r.recipientType}|${r.channel}`), [
      "PATIENT|WHATSAPP", "REFERRING_DOCTOR|WHATSAPP", "RELEASE_CHANNEL|KIORLY_CLINIC_IMPORT", "RELEASE_CHANNEL|PATIENT_LINK_OTP",
    ]);
  });
  it("no earlier release: nobody is affected (a doctor contact alone is not a recipient)", () => {
    assert.deepEqual(affectedRecipients({ releaseChannels: [], deliveries: [], anyReleased: false, hasReferringDoctor: true }), []);
  });
  it("recipient status follows the corrected version's own releases and deliveries", () => {
    const r = affectedRecipients(prior);
    const none = { releaseChannels: [], deliveries: [] };
    assert.deepEqual(r.map((x) => recipientStatus(x, none)), ["PENDING", "PENDING", "PENDING", "PENDING"]);
    const cur = { releaseChannels: ["PATIENT_LINK_OTP"], deliveries: [{ recipientType: "PATIENT", channel: "WHATSAPP", status: "FAILED" as const }] };
    assert.deepEqual(r.map((x) => recipientStatus(x, cur)), ["FAILED", "NOTIFIED", "PENDING", "NOTIFIED"]);
    assert.equal(recipientStatus(r[0]!, { ...cur, deliveries: [...cur.deliveries, { recipientType: "PATIENT", channel: "WHATSAPP", status: "SENT" }] }), "NOTIFIED", "a successful retry");
  });
  it("correction status: pending until released, partial while any recipient is not notified, complete when all are", () => {
    assert.equal(correctionStatus(false, ["NOTIFIED"]), "PENDING_RELEASE");
    assert.equal(correctionStatus(true, ["NOTIFIED", "PENDING"]), "RELEASED_PARTIAL");
    assert.equal(correctionStatus(true, ["NOTIFIED", "FAILED"]), "RELEASED_PARTIAL");
    assert.equal(correctionStatus(true, ["NOTIFIED", "NOTIFIED"]), "COMPLETE");
    assert.equal(correctionStatus(true, []), "COMPLETE");
  });
});
