import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { SloStateService } from "../src/modules/observability/slo-state.service";
import { type Lab, type TestApp, NORMAL, bootApp, call, enterAndTechValidate, makeLab, makeOrder, qcPass, releaseOrder, toProcessing } from "./helpers/app";

describe("service level indicators (L-P0-9)", () => {
  let t: TestApp, lab: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });
  const ind = (b: any, id: string) => b.indicators.find((i: any) => i.id === id);

  it("a fresh lab answers NO_DATA, never zeros presented as measurements; the settlement indicator says it cannot be measured here", async () => {
    const r = await call(t, "GET", "/ops/sli", { token: lab.tokens.BRANCH_MANAGER });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.indicators.length, 20);
    assert.equal(ind(r.body, "result_approval_latency").status, "NO_DATA");
    assert.equal(ind(r.body, "settlement_discrepancies").status, "NOT_MEASURABLE_HERE");
    assert.match(r.body.honesty, /proposals/);
    assert.equal((await call(t, "GET", "/ops/sli", { token: lab.tokens.RECEPTION })).status, 403);
  });

  it("after real work the indicators reflect persisted facts (approval latency, release rate, specimen registration) and the definitions endpoint lists all 20 unvalidated targets", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    await releaseOrder(t, lab, f);
    const r = await call(t, "GET", "/ops/sli?windowHours=1", { token: lab.tokens.BRANCH_MANAGER });
    assert.equal(ind(r.body, "result_approval_latency").status, "MEASURED");
    assert.ok(ind(r.body, "result_approval_latency").value.medianMinutes >= 0);
    assert.equal(ind(r.body, "report_release_success").value.releasedPercent, 100);
    assert.equal(ind(r.body, "sample_registration_success").value.successRatePercent, 100);
    assert.ok(ind(r.body, "order_creation_success").sample >= 1, "the POST /orders above was seen by the process");
    assert.ok(ind(r.body, "api_latency").value.p95Ms! > 0);
    const d = await call(t, "GET", "/ops/sli/definitions", { token: lab.tokens.BRANCH_MANAGER });
    assert.equal(d.body.definitions.length, 20); assert.ok(d.body.definitions.every((x: any) => x.targetValidated === false));
    const prom = await call(t, "GET", "/ops/metrics", { token: lab.tokens.BRANCH_MANAGER });
    assert.match(prom.body, /kiorly_lab_sli\{indicator="report_release_success",field="releasedPercent"\} 100/);
  });

  it("indicators are per organisation: another lab sees none of this lab's data", async () => {
    const other = await makeLab(t);
    const r = await call(t, "GET", "/ops/sli?windowHours=1", { token: other.tokens.BRANCH_MANAGER });
    assert.equal(ind(r.body, "report_release_success").value.releasedPercent, null);
    assert.equal(ind(r.body, "result_approval_latency").status, "NO_DATA");
  });
});

describe("E50 SLO per route class and Prometheus export", () => {
  let t: TestApp, lab: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("GET /ops/slo keeps its original fields and adds route-class objectives and state; permission unchanged", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    await call(t, "GET", `/orders/${f.orderId}`, { token: lab.tokens.OWNER });
    const r = await call(t, "GET", "/ops/slo", { token: lab.tokens.BRANCH_MANAGER });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.slo.name, "lab-api-availability");
    assert.ok(r.body.alert && r.body.samples, "original fields stay");
    assert.deepEqual(r.body.objectives.latencyP95, { thresholdMs: 500, shareWithin: 0.95 });
    assert.deepEqual(r.body.routeClasses.map((c: any) => c.id), ["machine_api", "public_links", "clinical_write", "clinical_read", "billing", "other"]);
    const ids = r.body.state.map((s: any) => s.id);
    for (const c of r.body.routeClasses) { assert.ok(ids.includes(`${c.id}.availability`)); assert.ok(ids.includes(`${c.id}.latency_p95`)); }
    assert.ok(ids.includes("release_tat"));
    const w = r.body.state.find((s: any) => s.id === "clinical_write.availability");
    assert.equal(w.status, "OK"); assert.ok(w.samples >= 1);
    assert.match(r.body.honesty, /not been validated/);
    assert.equal((await call(t, "GET", "/ops/slo", { token: lab.tokens.RECEPTION })).status, 403);
  });

  it("release-of-results TAT is measured from the database: on time is good, a late or overdue report is bad, a fresh one is pending, other labs are separate", async () => {
    const f = await makeOrder(t, lab, ["GLU"]);
    await releaseOrder(t, lab, f);
    let s = (await call(t, "GET", "/ops/slo", { token: lab.tokens.OWNER })).body.state.find((x: any) => x.id === "release_tat");
    assert.deepEqual([s.status, s.samples, s.sli], ["OK", 1, 1]);
    assert.equal(s.thresholdMinutes, 60);
    // an overdue unreleased report is a breach
    const g = await makeOrder(t, lab, ["TSH"], { patient: { fullName: "Overdue Tat", dateOfBirth: "1980-01-01", sex: "F", phone: "+201000077777" } });
    await toProcessing(t, lab, g);
    await qcPass(t, lab, lab.instruments.bench, ["TSH"]);
    await enterAndTechValidate(t, lab, g.orderId, { ...NORMAL });
    await call(t, "POST", `/orders/${g.orderId}/medical-validate`, { token: lab.tokens.AUTHORIZED_SIGNATORY });
    const signed = await call(t, "POST", `/orders/${g.orderId}/reports`, { token: lab.tokens.AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201);
    s = (await call(t, "GET", "/ops/slo", { token: lab.tokens.OWNER })).body.state.find((x: any) => x.id === "release_tat");
    assert.equal(s.pendingInsideTarget, 1, "just signed and still inside the 60 minutes: not counted yet");
    assert.equal(s.samples, 1);
    // two hours later the unreleased report is overdue: it counts against the SLO (clock passed in, nothing is backdated)
    const later = await t.app.get(SloStateService).releaseTat(lab.orgId, 24, new Date(Date.now() + 2 * 3_600_000));
    assert.deepEqual([later.samples, later.sli, later.status, later.pendingInsideTarget], [2, 0.5, "BREACH", 0]);
    const other = await makeLab(t);
    const o = (await call(t, "GET", "/ops/slo", { token: other.tokens.OWNER })).body.state.find((x: any) => x.id === "release_tat");
    assert.deepEqual([o.status, o.samples], ["NO_DATA", 0]);
  });

  it("GET /ops/slo/metrics is Prometheus text, carries every class, and needs the same permission", async () => {
    const r = await call(t, "GET", "/ops/slo/metrics", { token: lab.tokens.BRANCH_MANAGER });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /text\/plain; version=0\.0\.4/);
    assert.match(r.body, /# TYPE kiorly_lab_slo_target gauge/);
    assert.match(r.body, /kiorly_lab_slo_target\{slo="clinical_write.availability",class="clinical_write",kind="availability"\} 0.999/);
    assert.match(r.body, /kiorly_lab_slo_target\{slo="clinical_read.latency_p95",class="clinical_read",kind="latency_p95"\} 0.95/);
    assert.match(r.body, /kiorly_lab_slo_sli\{slo="release_tat",class="database",kind="release_tat"\}/);
    for (const line of r.body.trim().split("\n")) assert.match(line, /^(# (HELP|TYPE) \S+ .+|[a-z_]+\{[^}]*\} -?[0-9.e+-]+)$/);
    assert.equal((await call(t, "GET", "/ops/slo/metrics", { token: lab.tokens.RECEPTION })).status, 403);
    assert.equal((await call(t, "GET", "/ops/slo/metrics")).status, 401);
  });
});
