import { test } from "node:test";
import assert from "node:assert/strict";
import { burnRate, evaluate, sli } from "./slo";
import { requestStats } from "@kiorly/engines";
const { ApiStats } = requestStats;

const slo = { name: "lab-api-availability", target: 0.999 };
test("burn rate and alert levels", () => {
  assert.equal(sli({ good: 0, total: 0 }), 1);
  assert.ok(Math.abs(burnRate(slo, { good: 98, total: 100 }) - 20) < 1e-9);
  const ok = { good: 9999, total: 10000 }, bad = { good: 9800, total: 10000 }, slow = { good: 9930, total: 10000 };
  assert.equal(evaluate(slo, { m5: bad, m30: bad, h1: bad }).severity, "PAGE");
  assert.equal(evaluate(slo, { m5: ok, m30: bad, h1: bad }).severity, "TICKET"); // short window recovered: no page, the slower rule still notices
  assert.equal(evaluate(slo, { m5: slow, m30: slow, h1: slow }).severity, "TICKET");
  assert.equal(evaluate(slo, { m5: ok, m30: ok, h1: ok }).severity, "NONE");
});
test("fed from real ApiStats buckets", () => {
  const s = new ApiStats(); const now = Date.now();
  for (let i = 0; i < 200; i++) s.record("GET", "/api/v1/orders", i % 10 === 0 ? 503 : 200, 20, now - 60_000 * 2);
  const w = (min: number) => { const r = s.summary(() => true, min, now); return { good: r.requests - r.serverErrors, total: r.requests }; };
  const a = evaluate(slo, { m5: w(5), m30: w(30), h1: w(60) });
  assert.equal(a.severity, "PAGE"); assert.equal(a.burn.h1, 100); // 10% errors against a 0.1% budget
});
