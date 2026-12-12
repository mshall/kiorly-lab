import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/** @kiorly/patient-identity integration: a PatientRef is reused only on strong evidence; a shared phone never attaches two people. */
describe("Patient identity (PatientRef reuse rule, match endpoint, National ID validation)", () => {
  let t: TestApp;
  let lab: Lab;
  let other: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => t.close());
  const reg = (l: Lab, body: object) => call(t, "POST", "/patients", { token: l.tokens.RECEPTION, body });
  const audits = (id: string) => t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, action: "SHARED_PHONE_NEW_RECORD", entityId: id } });

  it("shared household phone: different people get two records and SHARED_PHONE_NEW_RECORD is audited (registration and order intake)", async () => {
    const mother = (await reg(lab, { fullName: "Fatma Hassan Ibrahim", phone: "+201055550001", dateOfBirth: "1985-02-02", sex: "F" })).body;
    const child = (await reg(lab, { fullName: "Youssef Karim Ibrahim", phone: "+201055550001", sex: "F", dateOfBirth: "2016-04-04" })).body;
    assert.notEqual(mother.id, child.id);
    assert.equal((await audits(child.id)).length, 1);
    assert.equal((await audits(mother.id)).length, 0);
    const viaOrder = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Ali Karim Ibrahim", phone: "01055550001", sex: "F", dateOfBirth: "2012-03-03" } });
    assert.notEqual(viaOrder.order.patient.id, child.id);
    assert.notEqual(viaOrder.order.patient.id, mother.id);
    assert.equal((await audits(viaOrder.order.patient.id)).length, 1);
    // the old rule attached "same phone + same date of birth": no longer
    const sameDob = (await reg(lab, { fullName: "Nour Samy Fathy", phone: "+201055550001", sex: "F", dateOfBirth: "2016-04-04" })).body;
    assert.notEqual(sameDob.id, child.id);
  });

  it("same person (same phone, same full name incl. Arabic spelling variants, any phone format) reuses ONE record; name alone or phone alone never does", async () => {
    const a = (await reg(lab, { fullName: "أحمد حسن علي", phone: "+201055550002", sex: "F", dateOfBirth: "1980-01-01" })).body;
    const b = (await reg(lab, { fullName: "احمد حسن علي", phone: "01055550002" })).body;
    assert.equal(a.id, b.id);
    const o = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "أحمد حسن علي", phone: "+20 105 555 0002", sex: "F", dateOfBirth: "1980-01-01" } });
    assert.equal(o.order.patient.id, a.id);
    assert.notEqual((await reg(lab, { fullName: "أحمد حسن علي", phone: "+201055550003" })).body.id, a.id);
    assert.notEqual((await reg(lab, { fullName: "Mona Sayed Fathy", phone: "+201055550002" })).body.id, a.id);
    assert.notEqual((await reg(lab, { fullName: "Ahmed", phone: "+201055550002" })).body.id, a.id, "one word is never enough");
  });

  it("twins (same surname, phone and date of birth, different given names) stay two records", async () => {
    const omar = (await reg(lab, { fullName: "Omar Tarek Mansour", phone: "+201055550004", dateOfBirth: "2015-06-06", sex: "M" })).body;
    const amr = (await reg(lab, { fullName: "Amr Tarek Mansour", phone: "+201055550004", dateOfBirth: "2015-06-06", sex: "M" })).body;
    assert.notEqual(omar.id, amr.id);
    assert.equal((await reg(lab, { fullName: "Omar Tarek Mansour", phone: "+201055550004", sex: "M", dateOfBirth: "2015-06-06" })).body.id, omar.id);
    // father and son: same name and phone, different date of birth
    assert.notEqual((await reg(lab, { fullName: "Omar Tarek Mansour", phone: "+201055550004", sex: "M", dateOfBirth: "1985-06-06" })).body.id, omar.id);
  });

  it("externalId and national id reuse; a national id with a conflicting sex or birth date does not", async () => {
    const e1 = (await reg(lab, { fullName: "Ext One Person", phone: "+201055550005", externalId: "kx-p-9" })).body;
    assert.equal((await reg(lab, { fullName: "Different Name Entirely", externalId: "kx-p-9" })).body.id, e1.id);
    const n1 = (await reg(lab, { fullName: "Salma Nid Holder", nationalId: "28503020100123", sex: "F", dateOfBirth: "1985-03-02" })).body;
    assert.equal((await reg(lab, { fullName: "Salma N.", nationalId: "28503020100123" })).body.id, n1.id);
    assert.notEqual((await reg(lab, { fullName: "Salma Nid Holder", nationalId: "28503020100123", sex: "M" })).body.id, n1.id);
    assert.notEqual((await reg(lab, { fullName: "Salma Nid Holder", nationalId: "28503020100123", sex: "F", dateOfBirth: "1990-01-01" })).body.id, n1.id);
  });

  it("invalid Egyptian National ID is a 400 NATIONAL_ID_INVALID on registration and on order intake; Arabic digits are accepted; foreign nationality is not format-checked", async () => {
    for (const bad of ["12345", "2980101123456X", "99801011234567", "29813011234567", "29801010099567", "39901011234567"]) {
      const r = await reg(lab, { fullName: "Bad Nid", nationalId: bad });
      assert.equal(r.status, 400, `${bad} ${JSON.stringify(r.body)}`); assert.equal(r.body.code, "NATIONAL_ID_INVALID");
    }
    const viaOrder = await call(t, "POST", "/orders", { token: lab.tokens.RECEPTION, body: { patient: { fullName: "Bad Nid Order", nationalId: "12345", sex: "F", dateOfBirth: "1990-01-01" }, testCodes: ["GLU"] } });
    assert.equal(viaOrder.status, 400); assert.equal(viaOrder.body.code, "NATIONAL_ID_INVALID");
    const ok = await reg(lab, { fullName: "Arabic Digits", nationalId: "٢٩٨٠١٠١١٢٣٤٥٦٧" });
    assert.equal(ok.status, 201); assert.equal(ok.body.nationalIdLast4, "4567");
    const foreign = await reg(lab, { fullName: "Foreign Visitor", nationalId: "P1234567", nationality: "German" });
    assert.equal(foreign.status, 201);
  });

  it("match endpoint: ranked candidates with masked identifiers, organisation isolated, 400 on an invalid id, explicit insufficient info", async () => {
    const x = (await reg(lab, { fullName: "Karim Adel Soliman", phone: "+201055550010", nationalId: "29501011234561", dateOfBirth: "1995-01-01", sex: "M" })).body;
    await reg(other, { fullName: "Karim Adel Soliman", phone: "+201055550010", nationalId: "29501011234561", dateOfBirth: "1995-01-01", sex: "M" });
    const m = await call(t, "POST", "/patients/identity/match", { token: lab.tokens.RECEPTION, body: { name: "Karim Adel Soliman", phone: "01055550010", nationalId: "29501011234561" } });
    assert.equal(m.status, 201, JSON.stringify(m.body));
    assert.equal(m.body.outcome, "VERIFIED_EXISTING");
    assert.deepEqual(m.body.candidates.map((c: { id: string }) => c.id), [x.id]);
    const s = JSON.stringify(m.body);
    assert.ok(!s.includes("Karim") && !s.includes("055550010") && !s.includes("29501011234561"), "no raw identifiers in the response");
    assert.match(m.body.candidates[0].masked.nationalId, /^\*{10}4561$/);
    // organisation B sees only its own record, never organisation A's
    const o = await call(t, "POST", "/patients/identity/match", { token: other.tokens.RECEPTION, body: { name: "Karim Adel Soliman", phone: "01055550010", nationalId: "29501011234561" } });
    assert.equal(o.body.candidates.length, 1);
    assert.notEqual(o.body.candidates[0].id, x.id);
    // a household member on the same phone is never verified
    const hh = await call(t, "POST", "/patients/identity/match", { token: lab.tokens.RECEPTION, body: { name: "Laila Adel Soliman", phone: "01055550010" } });
    assert.notEqual(hh.body.outcome, "VERIFIED_EXISTING");
    const bad = await call(t, "POST", "/patients/identity/match", { token: lab.tokens.RECEPTION, body: { nationalId: "12" } });
    assert.equal(bad.status, 400); assert.equal(bad.body.code, "NATIONAL_ID_INVALID");
    assert.equal((await call(t, "POST", "/patients/identity/match", { token: lab.tokens.RECEPTION, body: { name: "Karim" } })).body.outcome, "INSUFFICIENT_INFO");
    assert.equal((await call(t, "POST", "/patients/identity/match", { body: { name: "x" } })).status, 401);
  });
});
