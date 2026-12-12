import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/** Provider-side Kiorly Passport scan (mock mode) and the scored duplicates screen. Synthetic people only. */
describe("Passport scan (mock) + scored duplicates", () => {
  let t: TestApp; let lab: Lab; let other: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => t.close());
  const tok = (scenario: string, person = "p1") => `kxhp1.mock.${scenario}.${person}_${randomUUID().slice(0, 8)}`;
  const R = "/patients/identity/passport";
  const redeem = (token: string, l = lab, role: "RECEPTION" | "PHLEBOTOMIST" = "RECEPTION") => call(t, "POST", `${R}/redeem`, { token: l.tokens[role], body: { token } });
  const poll = (id: string, l = lab) => call(t, "GET", `${R}/approvals/${id}`, { token: l.tokens.RECEPTION });
  const confirm = (body: object, l = lab) => call(t, "POST", `${R}/confirm`, { token: l.tokens.RECEPTION, body });
  const scan = async (scenario = "approve", person = "p1", l = lab) => {
    const r = await redeem(tok(scenario, person), l); assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.status, "PENDING_PATIENT_APPROVAL");
    assert.equal((await poll(r.body.approvalId, l)).body.status, "PENDING_PATIENT_APPROVAL");
    return (await poll(r.body.approvalId, l)).body;
  };

  it("pending, then granted with only the granted fields and a draft; nothing is created by scanning", async () => {
    const before = await t.prisma.patientRef.count({ where: { orgId: lab.orgId } });
    const r = await scan("partial", "p2");
    assert.equal(r.status, "GRANTED"); assert.deepEqual(r.grantedFields, ["name", "dob"]); assert.deepEqual(r.notGrantedFields, ["sex", "phone", "nationalIdLast4"]);
    assert.equal(r.fields.phone, undefined); assert.equal(r.draft.phone, undefined); assert.equal(r.draft.dateOfBirth, "1984-11-02");
    assert.equal(r.match.candidates.length, 0); assert.equal(r.linkedPatientId, null);
    assert.equal(await t.prisma.patientRef.count({ where: { orgId: lab.orgId } }), before);
  });

  it("CREATE makes a patient with an MRN carrying the pseudonym; a second scan finds it as VERIFIED_EXISTING; a duplicate CREATE is refused", async () => {
    const r = await scan("approve", "p1");
    const c = await confirm({ action: "CREATE", kiorexPatientRef: r.kiorexPatientRef, draft: { fullName: r.draft.fullName, phone: r.draft.phone, dateOfBirth: r.draft.dateOfBirth, sex: r.draft.sex } });
    assert.equal(c.status, 201, JSON.stringify(c.body)); assert.match(c.body.mrn, /^MRN-\d{6}$/);
    const row = await t.prisma.patientRef.findUniqueOrThrow({ where: { id: c.body.patientId } });
    assert.equal(row.kiorexPassportRef, r.kiorexPatientRef); assert.equal(row.orgId, lab.orgId);
    const again = (await redeem(tok("granted", "p1"))).body;
    assert.equal(again.linkedPatientId, c.body.patientId); assert.equal(again.match.candidates[0].outcome, "VERIFIED_EXISTING");
    assert.ok(again.match.candidates[0].reasons.some((x: any) => x.attribute === "externalId" && x.result === "agree"));
    const dup = await confirm({ action: "CREATE", kiorexPatientRef: r.kiorexPatientRef, draft: { fullName: "Someone Else" } });
    assert.equal(dup.status, 409); assert.equal(dup.body.code, "PASSPORT_REF_ALREADY_LINKED");
  });

  it("a lookalike is only a candidate; LINK is the staff's explicit choice and never merges or edits demographics", async () => {
    const existing = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "ليلى خالد فتحي", phone: "01000000103", dateOfBirth: "2001-03-09", sex: "F", email: "keep@example.test" } })).body;
    const r = (await redeem(tok("granted", "p3"))).body;
    assert.equal(r.linkedPatientId, null); assert.equal(r.match.candidates[0].id, existing.id);
    assert.equal((await t.prisma.patientRef.findUniqueOrThrow({ where: { id: existing.id } })).kiorexPassportRef, null, "never linked automatically");
    const l = await confirm({ action: "LINK", kiorexPatientRef: r.kiorexPatientRef, patientId: existing.id });
    assert.equal(l.status, 201, JSON.stringify(l.body));
    const after = await t.prisma.patientRef.findUniqueOrThrow({ where: { id: existing.id } });
    assert.equal(after.kiorexPassportRef, r.kiorexPatientRef); assert.equal(after.email, "keep@example.test");
    assert.equal(await t.prisma.patientRef.count({ where: { orgId: lab.orgId, fullName: "ليلى خالد فتحي" } }), 1);
  });

  it("LINK refuses a ref linked elsewhere, a patient linked to a different person and a patient of another organisation", async () => {
    const a = await scan("approve", "p2");
    const c1 = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "Link Target One", phone: "+201077770001" } })).body;
    const c2 = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "Link Target Two", phone: "+201077770002" } })).body;
    assert.equal((await confirm({ action: "LINK", kiorexPatientRef: a.kiorexPatientRef, patientId: c1.id })).status, 201);
    assert.equal((await confirm({ action: "LINK", kiorexPatientRef: a.kiorexPatientRef, patientId: c2.id })).body.code, "PASSPORT_REF_ALREADY_LINKED");
    const b = await scan("approve", "p4");
    assert.equal((await confirm({ action: "LINK", kiorexPatientRef: b.kiorexPatientRef, patientId: c1.id })).body.code, "PATIENT_LINKED_TO_OTHER_PASSPORT");
    const foreign = (await call(t, "POST", "/patients", { token: other.tokens.RECEPTION, body: { fullName: "Other Org Person", phone: "+201077770003" } })).body;
    assert.equal((await confirm({ action: "LINK", kiorexPatientRef: b.kiorexPatientRef, patientId: foreign.id })).status, 404);
    assert.equal((await confirm({ action: "CREATE", kiorexPatientRef: "not-a-ref", draft: { fullName: "X Y" } })).status, 400);
  });

  it("expired, invalid and replayed codes give closed codes; deny, expire and revoke end the request without data", async () => {
    const exp = await redeem(tok("expired")); assert.equal(exp.status, 410); assert.equal(exp.body.code, "PASSPORT_TOKEN_EXPIRED");
    const inv = await redeem("kxhp1.mock.invalid.x"); assert.equal(inv.status, 400); assert.equal(inv.body.code, "PASSPORT_TOKEN_INVALID");
    const once = tok("approve"); assert.equal((await redeem(once)).status, 201);
    const rep = await redeem(once); assert.equal(rep.status, 409); assert.equal(rep.body.code, "PASSPORT_TOKEN_REPLAYED");
    assert.equal(JSON.stringify([exp.body, inv.body, rep.body]).includes("kxhp1"), false);
    for (const [s, st] of [["deny", "DENIED"], ["expire", "EXPIRED"], ["revoke", "REVOKED"]] as const) {
      const r = await redeem(tok(s)); await poll(r.body.approvalId); const end = await poll(r.body.approvalId);
      assert.equal(end.body.status, st); assert.equal(end.body.fields, undefined);
    }
  });

  it("cross-organisation isolation: another lab cannot poll the approval, gets a different pseudonym and sees none of this lab's patients", async () => {
    const r = await redeem(tok("approve", "p5"));
    assert.equal((await poll(r.body.approvalId, other)).status, 404);
    const mine = await scan("approve", "p5"); const theirs = await scan("approve", "p5", other);
    assert.notEqual(mine.kiorexPatientRef, theirs.kiorexPatientRef); assert.equal(theirs.match.candidates.length, 0);
  });

  it("permissions and audit: a phlebotomist cannot scan; audit rows hold codes and counts only", async () => {
    assert.equal((await redeem(tok("granted"), lab, "PHLEBOTOMIST")).status, 403);
    assert.equal((await call(t, "POST", `${R}/redeem`, { body: { token: tok("granted") } })).status, 401);
    const rows = await t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, action: { in: ["passport.scan_outcome", "passport.scan_refused", "patient.passport_link", "patient.passport_create"] } } });
    assert.ok(rows.length > 0);
    const text = JSON.stringify(rows.map((x) => x.meta));
    for (const v of ["kxhp1", "kxpr_", "منى", "Mona", "+2010", "1984-11-02"]) assert.equal(text.includes(v), false, v);
  });

  describe("duplicates screen scored by the matcher", () => {
    it("proposes the likely duplicate with a score and explainable pairs; twins are not proposed", async () => {
      const a = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "Salma Dup Sample", sex: "F", dateOfBirth: "1991-07-07", phone: "+201333333331" } })).body;
      const b = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "salma  dup sample", dateOfBirth: "1991-07-07", sex: "F", phone: "+201333333332" } })).body;
      const tw1 = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "Omar Tarek Twin", dateOfBirth: "2015-03-03", sex: "M", phone: "+201333333340" } })).body;
      const tw2 = (await call(t, "POST", "/patients", { token: lab.tokens.RECEPTION, body: { fullName: "Amr Tarek Twin", dateOfBirth: "2015-03-03", sex: "M", phone: "+201333333340" } })).body;
      const d = await call(t, "GET", "/patient-registry/duplicates", { token: lab.tokens.SUPERVISOR });
      assert.equal(d.status, 200);
      const g = d.body.find((x: any) => x.members.some((m: any) => m.id === a.id) && x.members.some((m: any) => m.id === b.id));
      assert.ok(g, "the duplicate is proposed");
      assert.ok(g.score >= 0.6 && g.score < 1); assert.equal(g.outcome, "POSSIBLE_MATCH"); assert.ok(g.reasons.includes("NAME_DOB"));
      assert.ok(g.pairs[0].reasons.some((r: any) => r.attribute === "name" && r.result === "agree"));
      assert.equal(JSON.stringify(g.pairs).includes("Salma"), false, "pairs hold attributes, not values");
      assert.equal(g.members[0].nationalIdHash, undefined);
      assert.equal(d.body.some((x: any) => x.members.some((m: any) => m.id === tw1.id) && x.members.some((m: any) => m.id === tw2.id)), false, "twins are not proposed");
      assert.equal((await call(t, "GET", "/patient-registry/duplicates", { token: lab.tokens.RECEPTION })).status, 403);
    });
  });
});
