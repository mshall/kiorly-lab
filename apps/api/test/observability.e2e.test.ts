import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, releaseOrder } from "./helpers/app";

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
