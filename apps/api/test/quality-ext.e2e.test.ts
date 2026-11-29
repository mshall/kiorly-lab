import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { competencyState, evidenceStatus } from "../src/modules/quality/quality-ext.service";

describe("quality completion: internal audits, management review, competency, accreditation evidence", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("pure rules: evidence lapses by date; competency follows the latest assessment and its validity", () => {
    const now = new Date("2027-06-01");
    assert.equal(evidenceStatus(null, now), "CURRENT"); assert.equal(evidenceStatus(new Date("2027-01-01"), now), "EXPIRED");
    assert.equal(competencyState([], now), "NOT_ASSESSED");
    assert.equal(competencyState([{ result: "COMPETENT", assessedAt: new Date("2026-01-01"), validUntil: new Date("2027-01-01") }], now), "EXPIRED");
    assert.equal(competencyState([{ result: "COMPETENT", assessedAt: new Date("2026-01-01"), validUntil: null }, { result: "NOT_YET_COMPETENT", assessedAt: new Date("2027-02-01"), validUntil: null }], now), "NOT_YET_COMPETENT", "the latest wins");
  });

  it("audit lifecycle: planned, started, findings only by the auditor; major and minor findings raise non-conformities, an observation does not; complete closes it", async () => {
    const audit = await call(t, "POST", "/quality/audits", { token: T().SUPERVISOR, body: { title: "Pre-analytical audit (synthetic)", scope: "Reception and phlebotomy", plannedAt: new Date(Date.now() + 86_400_000).toISOString(), auditorId: lab.staff.TECHNOLOGIST.id } });
    assert.equal(audit.status, 201, JSON.stringify(audit.body));
    const id = audit.body.id;
    assert.equal((await call(t, "POST", "/quality/audits", { token: T().RECEPTION, body: { title: "x y z", scope: "abc", plannedAt: new Date().toISOString(), auditorId: lab.staff.TECHNOLOGIST.id } })).status, 403);
    const early = await call(t, "POST", `/quality/audits/${id}/findings`, { token: T().TECHNOLOGIST, body: { clause: "5.4", severity: "MINOR", description: "label legibility" } });
    assert.equal(early.body.code, "AUDIT_NOT_IN_PROGRESS");
    assert.equal((await call(t, "POST", `/quality/audits/${id}/start`, { token: T().SUPERVISOR })).body.status, "IN_PROGRESS");
    assert.equal((await call(t, "POST", `/quality/audits/${id}/findings`, { token: T().SUPERVISOR, body: { clause: "5.4", severity: "MINOR", description: "label legibility" } })).body.code, "ONLY_THE_AUDITOR_RECORDS_FINDINGS");
    const major = await call(t, "POST", `/quality/audits/${id}/findings`, { token: T().TECHNOLOGIST, body: { clause: "5.4.2", severity: "MAJOR", description: "specimen received without two identifiers" } });
    const obs = await call(t, "POST", `/quality/audits/${id}/findings`, { token: T().TECHNOLOGIST, body: { clause: "4.3", severity: "OBSERVATION", description: "signage could be clearer" } });
    assert.equal(major.status, 201, JSON.stringify(major.body)); assert.ok(major.body.ncrId); assert.equal(obs.body.ncrId, null);
    const ncr = await t.prisma.ncr.findUniqueOrThrow({ where: { id: major.body.ncrId } });
    assert.deepEqual([ncr.source, ncr.severity, ncr.relatedType, ncr.relatedId], ["AUDIT", "MAJOR", "InternalAudit", id]);
    assert.equal((await call(t, "POST", `/quality/audits/${id}/complete`, { token: T().TECHNOLOGIST, body: { summary: "two findings, one observation" } })).body.status, "COMPLETED");
    assert.equal((await call(t, "POST", `/quality/audits/${id}/findings`, { token: T().TECHNOLOGIST, body: { clause: "1", severity: "MINOR", description: "after completion" } })).body.code, "AUDIT_NOT_IN_PROGRESS");
    assert.equal((await call(t, "GET", "/quality/audits", { token: T().TECHNOLOGIST })).body[0].findings.length, 2);
  });

  it("management review freezes its inputs (open NCRs, audits, indicators), raises actions as non-conformities, and is append-only", async () => {
    const inp = await call(t, "GET", "/quality/management-reviews/inputs", { token: T().SUPERVISOR });
    assert.equal(inp.body.openMajorNonConformities, 1); assert.equal(inp.body.auditsCompleted12m, 1); assert.equal(inp.body.indicators.length, 20);
    const bad = await call(t, "POST", "/quality/management-reviews", { token: T().SUPERVISOR, body: { heldAt: new Date().toISOString(), attendees: ["Only One"], decisions: "not enough people" } });
    assert.equal(bad.status, 400);
    const r = await call(t, "POST", "/quality/management-reviews", { token: T().SUPERVISOR, body: { heldAt: new Date().toISOString(), attendees: ["Dr Director", "Quality lead"], decisions: "retrain reception on identification; re-audit in 3 months", actions: [{ title: "Retrain reception on two-identifier check", description: "all reception staff, record attendance" }] } });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.actionNcrIds.length, 1); assert.equal(r.body.inputs.openMajorNonConformities, 1);
    await assert.rejects(t.prisma.managementReview.update({ where: { id: r.body.id }, data: { decisions: "changed" } }), /append|forbid|not allowed|immutable/i);
    assert.equal((await call(t, "GET", "/quality/management-reviews", { token: T().TECHNOLOGIST })).body.length, 1);
  });

  it("competency: nobody assesses themselves; the matrix shows the latest state per person and competency, expired and not-yet-competent are visible", async () => {
    const as = (b: object, who: keyof Lab["tokens"] = "SUPERVISOR") => call(t, "POST", "/quality/competency", { token: T()[who], body: b });
    assert.equal((await as({ staffId: lab.staff.SUPERVISOR.id, competency: "venepuncture", result: "COMPETENT" })).body.code, "CANNOT_ASSESS_YOURSELF");
    assert.equal((await as({ staffId: lab.staff.PHLEBOTOMIST.id, competency: "venepuncture", result: "COMPETENT", validUntil: new Date(Date.now() + 86_400_000 * 300).toISOString() })).status, 201);
    assert.equal((await as({ staffId: lab.staff.TECHNOLOGIST.id, competency: "venepuncture", result: "NOT_YET_COMPETENT" })).status, 201);
    await t.prisma.competencyRecord.create({ data: { orgId: lab.orgId, staffId: lab.staff.RECEPTION.id, competency: "VENEPUNCTURE", result: "COMPETENT", assessedBy: lab.staff.SUPERVISOR.id, assessedAt: new Date(Date.now() - 86_400_000 * 400), validUntil: new Date(Date.now() - 86_400_000 * 35) } });
    await assert.rejects(t.prisma.competencyRecord.create({ data: { orgId: lab.orgId, staffId: "x", competency: "Y", result: "COMPETENT", assessedBy: "x" } }), /assessor_chk/);
    const m = (await call(t, "GET", "/quality/competency", { token: T().TECHNOLOGIST })).body;
    const st = (id: string) => m.staff.find((s: any) => s.id === id).states.VENEPUNCTURE;
    assert.deepEqual([st(lab.staff.PHLEBOTOMIST.id), st(lab.staff.TECHNOLOGIST.id), st(lab.staff.RECEPTION.id), st(lab.staff.FINANCE.id)], ["COMPETENT", "NOT_YET_COMPETENT", "EXPIRED", "NOT_ASSESSED"]);
    assert.equal((await as({ staffId: lab.staff.FINANCE.id, competency: "x", result: "COMPETENT" }, "RECEPTION")).status, 403);
  });

  it("accreditation evidence coverage: a clause is covered only by current evidence; missing and expired are shown; the page says it is not an accreditation", async () => {
    const add = (b: object) => call(t, "POST", "/quality/accreditation/evidence", { token: T().SUPERVISOR, body: b });
    assert.equal((await add({ clause: "6.2", title: "Competence records", evidenceRef: "DOC-HR-01", validUntil: new Date(Date.now() + 86_400_000 * 200).toISOString() })).body.status, "CURRENT");
    assert.equal((await add({ clause: "6.4", title: "Equipment calibration", evidenceRef: "DOC-EQ-07", validUntil: new Date(Date.now() - 86_400_000).toISOString() })).body.status, "EXPIRED");
    const c = await call(t, "GET", "/quality/accreditation/coverage?required=6.2,6.4,7.1", { token: T().TECHNOLOGIST });
    assert.deepEqual(c.body.rows.map((r: any) => [r.clause, r.status]), [["6.2", "COVERED"], ["6.4", "EXPIRED"], ["7.1", "MISSING"]]);
    assert.deepEqual([c.body.covered, c.body.total], [1, 3]); assert.match(c.body.note, /not an accreditation/);
  });
});
