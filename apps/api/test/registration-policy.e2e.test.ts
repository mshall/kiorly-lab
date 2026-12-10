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

  it("a laboratory can require a complete record before the order exists; off by default; STAT never blocks", async () => {
    const lab = await makeLab(t);
    const order = (n: number, extra: object = {}) => call(t, "POST", "/orders", { token: lab.tokens.RECEPTION, body: { patient: { fullName: `Synthetic Incomplete ${n}`, phone: `+2010000099${n}${n}` }, testCodes: ["GLU"], ...extra } });
    assert.equal((await order(1)).status, 201);
    const set = await call(t, "PUT", "/config/entries", { token: lab.tokens.OWNER, body: { key: "orders.require_complete_patient", level: "org", value: true } });
    assert.ok(set.status < 300, JSON.stringify(set.body));
    const refused = await order(2);
    assert.equal(refused.body.code, "PATIENT_INCOMPLETE_FOR_ORDER", JSON.stringify(refused.body));
    assert.equal((await order(3, { priority: "STAT" })).status, 201);
  });

  it("registers dependent, international and temporary patients; an incomplete one is refused and no passport number is kept", async () => {
    const lab = await makeLab(t);
    const make = (body: object) => call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body });
    const bad = await make({ fullName: "Synthetic Child", dateOfBirth: "2020-01-01", registration: { mode: "E_AUTHORIZED_REPRESENTATIVE" } });
    assert.equal(bad.body.code, "REGISTRATION_INCOMPLETE", JSON.stringify(bad.body));
    const child = await make({ fullName: "Synthetic Child", dateOfBirth: "2020-01-01", registration: { mode: "E_AUTHORIZED_REPRESENTATIVE", representative: { name: "Synthetic Parent", relationship: "PARENT" } } });
    assert.equal(child.status, 201, JSON.stringify(child.body));
    const abroad = await make({ fullName: "Synthetic Visitor", dateOfBirth: "1980-01-01", registration: { mode: "F_INTERNATIONAL", travelDocument: { number: "X12345678", issuingCountry: "fr" } } });
    assert.equal(abroad.status, 201, JSON.stringify(abroad.body));
    const temp = await make({ fullName: "Synthetic Unknown", registration: { mode: "D_TEMPORARY_UNKNOWN" } });
    assert.equal(temp.status, 201, JSON.stringify(temp.body));
    const rows = await t.prisma.patientRef.findMany({ where: { orgId: lab.orgId } });
    assert.ok(!JSON.stringify(rows).includes("X12345678"));
    assert.equal((rows.find((r) => r.id === temp.body.id)!.registration as { provisional: boolean }).provisional, true);
  });
});
