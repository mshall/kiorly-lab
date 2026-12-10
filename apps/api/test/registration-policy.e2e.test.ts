// Shared laboratory registration policy on the write paths (V4.3 sections 20 to 22). Synthetic data.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

describe("registration policy before a specimen is taken", () => {
  let t: TestApp;
  before(async () => { t = await bootApp(); });
  after(async () => { await t.close(); });

  const collect = (token: string, s: { id: string; barcode: string }) => call(t, "POST", `/specimens/${s.id}/collect`, { token, body: { scannedBarcode: s.barcode } });
  


  it("refuses collection until the record has sex and date of birth, then allows it", async () => {
    const lab = await makeLab(t);
    const f = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Thin Record", phone: "+201007770001", externalId: "thin-1" }, identifiersChecked: ["phone", "externalId"] });
    const refused = await collect(lab.tokens.RECEPTION, f.specimens[0]!);
    assert.deepEqual([refused.status, refused.body.code, [...refused.body.missing].sort()], [409, "PATIENT_INCOMPLETE_FOR_COLLECTION", ["dobOrApproxAge", "sex"]]);
    const fixed = await call(t, "PUT", `/patients/${f.order.patientId}`, { token: lab.tokens.RECEPTION, body: { sex: "F", dateOfBirth: "1990-05-10" } });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.equal((await collect(lab.tokens.RECEPTION, f.specimens[0]!)).status, 201);
  });

  it("never blocks an emergency (STAT) order", async () => {
    const lab = await makeLab(t);
    const f = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Urgent Unknown", phone: "+201007770002", externalId: "thin-2" }, identifiersChecked: ["phone", "externalId"], priority: "STAT" });
    assert.equal((await collect(lab.tokens.RECEPTION, f.specimens[0]!)).status, 201);
  });

  it("does not accept a blank name on create or update", async () => {
    const lab = await makeLab(t);
    assert.equal((await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "    " } })).status, 400);
    const p = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "Real Name" } })).body;
    assert.equal((await call(t, "PUT", `/patients/${p.id}`, { token: lab.tokens.RECEPTION, body: { fullName: "   " } })).status, 400);
  });
});
