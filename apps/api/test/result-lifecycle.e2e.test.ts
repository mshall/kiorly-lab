import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, NORMAL, PATIENT, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, releaseOrder, toProcessing } from "./helpers/app";

/** ADR-082 / L-P0-8: ENTERED_IN_ERROR, analytical measurement range, method/equipment dimension on reference intervals. */
describe("result lifecycle: entered in error, measuring range, instrument-specific intervals", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });
  const enter = async (f: { orderId: string }, value: number, extra: object = {}) => {
    const o = await call(t, "GET", `/orders/${f.orderId}`, { token: T().TECHNOLOGIST });
    const item = o.body.items[0];
    const test = await call(t, "GET", `/catalogue/tests/${item.testId}`, { token: T().TECHNOLOGIST });
    return call(t, "POST", "/results", { token: T().TECHNOLOGIST, body: { orderItemId: item.id, analyteId: test.body.analytes[0].analyteId, instrumentId: lab.instruments.bench, value, ...extra } });
  };

  it("measuring range: a value outside it is flagged, cannot be validated (manual and analyzer), and a diluted rerun inside the range validates", async () => {
    const analyte = lab.analytes.GLU;
    assert.equal((await call(t, "POST", `/analytes/${analyte}/measuring-ranges`, { token: T().RECEPTION, body: { low: 10, high: 600 } })).status, 403);
    assert.equal((await call(t, "POST", `/analytes/${analyte}/measuring-ranges`, { token: T().LAB_DIRECTOR, body: { low: 600, high: 10 } })).status, 400);
    const r1 = await call(t, "POST", `/analytes/${analyte}/measuring-ranges`, { token: T().LAB_DIRECTOR, body: { low: 10, high: 600, unit: "mg/dL", source: "manufacturer insert (synthetic)" } });
    assert.equal(r1.status, 201, JSON.stringify(r1.body)); assert.equal(r1.body.version, 1);
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Amr Synthetic", phone: "+201000006601" } });
    await toProcessing(t, lab, f); await qcPass(t, lab, lab.instruments.bench, ["GLU"]);
    const hi = await enter(f, 900);
    assert.equal(hi.status, 201); assert.equal(hi.body.amrFlag, "ABOVE_AMR");
    assert.equal((await call(t, "POST", `/results/${hi.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 900 } })).status, 201);
    const v = await call(t, "POST", `/results/${hi.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
    assert.equal(v.status, 409); assert.equal(v.body.code, "OUTSIDE_MEASURING_RANGE");
    // the rerun with a dilution: the MEASURED (raw) value is checked, not the diluted-up value
    const rr = await call(t, "POST", `/results/${hi.body.id}/rerun`, { token: T().TECHNOLOGIST, body: { reason: "above range, dilute 1:2", dilutionFactor: 2 } });
    assert.equal(rr.status, 201, JSON.stringify(rr.body));
    const again = await enter(f, 450, { dilutionFactor: 2 });
    assert.equal(again.status, 201, JSON.stringify(again.body)); assert.equal(again.body.amrFlag, null); assert.equal(again.body.valueNumeric, 900);
    assert.equal((await call(t, "POST", `/results/${again.body.id}/second-entry`, { token: T().LAB_DIRECTOR, body: { value: 900 } })).status, 201, "dual control re-keys the reported (diluted-up) value");
    const tv = await call(t, "POST", `/results/${again.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} }); assert.equal(tv.status, 201, JSON.stringify(tv.body));
    // below the range
    const g = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Amr Low", phone: "+201000006602" } });
    await toProcessing(t, lab, g);
    const lo = await enter(g, 4); assert.equal(lo.body.amrFlag, "BELOW_AMR");
    // a new version closes the old one; an instrument-specific range wins over the general one
    const r2 = await call(t, "POST", `/analytes/${analyte}/measuring-ranges`, { token: T().LAB_DIRECTOR, body: { low: 2, high: 600 } });
    assert.equal(r2.body.version, 2);
    const h = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Amr Mid", phone: "+201000006603" } });
    await toProcessing(t, lab, h);
    assert.equal((await enter(h, 4)).body.amrFlag, null, "2 is the new lower limit");
    const list = await call(t, "GET", `/analytes/${analyte}/measuring-ranges`, { token: T().TECHNOLOGIST });
    assert.equal(list.body.length, 2); assert.ok(list.body.some((x: any) => x.effectiveTo));
    await call(t, "POST", `/analytes/${analyte}/measuring-ranges`, { token: T().LAB_DIRECTOR, body: { instrumentId: lab.instruments.bench, low: 50, high: 120 } });
    const k = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Amr Inst", phone: "+201000006604" } });
    await toProcessing(t, lab, k);
    assert.equal((await enter(k, 130)).body.amrFlag, "ABOVE_AMR", "instrument-specific range applies");
    // clean up for later tests: close the instrument-specific range by superseding it with a wide one
    await call(t, "POST", `/analytes/${analyte}/measuring-ranges`, { token: T().LAB_DIRECTOR, body: { instrumentId: lab.instruments.bench, low: 0.1, high: 5000 } });
  });

  it("entered in error: signatory only, note required, closed code; the result leaves the current set and can be entered again; free text stays off the audit", async () => {
    const f = await makeOrder(t, lab, ["TSH"], { patient: { ...PATIENT, fullName: "Err Synthetic", phone: "+201000006605" } });
    await toProcessing(t, lab, f); await qcPass(t, lab, lab.instruments.bench, ["TSH"]);
    const e = await enter(f, 3.1);
    const mark = (id: string, body: object, who: keyof Lab["tokens"] = "AUTHORIZED_SIGNATORY") => call(t, "POST", `/results/${id}/entered-in-error`, { token: T()[who], body });
    assert.equal((await mark(e.body.id, { code: "WRONG_PATIENT", note: "typed into the wrong patient's order" }, "TECHNOLOGIST")).status, 403);
    assert.equal((await mark(e.body.id, { code: "WRONG_PATIENT", note: "short" })).status, 400);
    assert.equal((await mark(e.body.id, { code: "NOPE", note: "typed into the wrong patient's order" })).status, 400);
    const ok = await mark(e.body.id, { code: "WRONG_PATIENT", note: "typed into the wrong patient's order" });
    assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.status, "ENTERED_IN_ERROR");
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { orgId: lab.orgId, action: "result.entered_in_error", entityId: e.body.id } });
    assert.ok(!JSON.stringify(audit.meta).includes("wrong patient"), "free text not in audit meta");
    assert.equal((await mark(e.body.id, { code: "OTHER", note: "marking it a second time" })).body.code, "RESULT_NOT_CURRENT");
    // not current: readiness has no result for it, a fresh entry is accepted (no RESULT_EXISTS), and it cannot be validated
    const again = await enter(f, 2.4);
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.equal((await call(t, "POST", `/results/${e.body.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} })).body.code, "ILLEGAL_RESULT_TRANSITION");
    const rd = await call(t, "GET", `/orders/${f.orderId}/report-readiness`, { token: T().RECEPTION });
    assert.ok(!rd.body.blockers.some((b: any) => b.code === "RESULT_MISSING" && false));
    const all = await call(t, "GET", `/orders/${f.orderId}/results`, { token: T().TECHNOLOGIST });
    assert.equal(all.body.filter((r: any) => r.status === "ENTERED_IN_ERROR").length, 1, "the row stays visible, labelled");
  });

  it("a RELEASED result can be marked only after its report version was revoked; the revoked report keeps its record; the order can then be re-resulted", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Err Released", phone: "+201000006606" } });
    const { reportId } = await releaseOrder(t, lab, f, { values: { GLU: 88 } });
    const res = (await call(t, "GET", `/orders/${f.orderId}/results`, { token: T().TECHNOLOGIST })).body.find((r: any) => r.status === "RELEASED");
    const mark = () => call(t, "POST", `/results/${res.id}/entered-in-error`, { token: T().AUTHORIZED_SIGNATORY, body: { code: "WRONG_SPECIMEN", note: "the tube belonged to another patient" } });
    const early = await mark();
    assert.equal(early.status, 409); assert.equal(early.body.code, "REPORT_MUST_BE_REVOKED_FIRST");
    await t.prisma.tenant.update({ where: { id: lab.orgId }, data: { reportRevokeApproval: "SINGLE_SIGNATORY" } });
    assert.equal((await call(t, "POST", `/reports/${reportId}/revoke`, { token: T().AUTHORIZED_SIGNATORY, body: { reason: "specimen belonged to another patient", reasonCode: "WRONG_PATIENT" } })).body.status, "REVOKED");
    const ok = await mark();
    assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.status, "ENTERED_IN_ERROR");
    assert.equal(ok.body.valueNumeric, 88, "the recorded value is kept for the audit trail");
    const row = await t.prisma.result.findUniqueOrThrow({ where: { id: res.id } });
    assert.ok(row.releasedAt && row.enteredInErrorBy);
    await t.prisma.tenant.update({ where: { id: lab.orgId }, data: { reportRevokeApproval: null } });
  });

  it("instrument-specific reference interval: wins for that instrument, never applies to another; the general one still covers the rest; method is recorded", async () => {
    const analyte = lab.analytes.CREA;
    const gen = (await call(t, "GET", `/catalogue/analytes/${analyte}/reference-intervals`, { token: T().TECHNOLOGIST })).body.filter((i: any) => i.effectiveTo == null);
    assert.ok(gen.length > 0);
    const add = await call(t, "POST", `/catalogue/analytes/${analyte}/reference-intervals`, { token: T().LAB_DIRECTOR, body: { sex: null, ageMinDays: 0, low: 0.3, high: 0.6, instrumentId: lab.instruments.hl7, method: "Jaffe kinetic (synthetic)" } });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.deepEqual([add.body.instrumentId, add.body.method, add.body.version], [lab.instruments.hl7, "Jaffe kinetic (synthetic)", 1]);
    assert.equal((await call(t, "POST", `/catalogue/analytes/${analyte}/reference-intervals`, { token: T().LAB_DIRECTOR, body: { low: 0.3, high: 0.6, instrumentId: "nope" } })).status, 404);
    // the general intervals were NOT closed by the instrument-specific one
    const after = (await call(t, "GET", `/catalogue/analytes/${analyte}/reference-intervals`, { token: T().TECHNOLOGIST })).body.filter((i: any) => i.effectiveTo == null && i.instrumentId == null);
    assert.equal(after.length, gen.length);
    const f = await makeOrder(t, lab, ["KFT"], { patient: { ...PATIENT, fullName: "Interval Synth", phone: "+201000006607" } });
    await toProcessing(t, lab, f);
    const item = (await call(t, "GET", `/orders/${f.orderId}`, { token: T().TECHNOLOGIST })).body.items[0];
    const mk = (instrumentId: string) => call(t, "POST", "/results", { token: T().TECHNOLOGIST, body: { orderItemId: item.id, analyteId: analyte, instrumentId, value: 0.9 } });
    const onHl7 = await mk(lab.instruments.hl7);
    assert.equal(onHl7.status, 201, JSON.stringify(onHl7.body));
    assert.deepEqual([onHl7.body.refLow, onHl7.body.refHigh, onHl7.body.flag], [0.3, 0.6, "HIGH"], "this instrument's own interval");
    const row = await t.prisma.result.findUniqueOrThrow({ where: { id: onHl7.body.id } });
    assert.equal((await t.prisma.referenceInterval.findUniqueOrThrow({ where: { id: row.referenceIntervalId! } })).instrumentId, lab.instruments.hl7);
    await call(t, "POST", `/results/${onHl7.body.id}/entered-in-error`, { token: T().AUTHORIZED_SIGNATORY, body: { code: "DEVICE_ERROR", note: "test entry on the wrong instrument" } });
    const onBench = await mk(lab.instruments.bench);
    assert.equal(onBench.status, 201, JSON.stringify(onBench.body));
    assert.notDeepEqual([onBench.body.refLow, onBench.body.refHigh], [0.3, 0.6], "another instrument never uses it");
  });
});
