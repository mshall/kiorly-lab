import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requestStats } from "@kiorex/engines";
const { ApiStats, pct } = requestStats;
import { SLI_DEFINITIONS } from "./kpi-definitions";

describe("api stats and definitions", () => {
  it("route classes strip ids and query strings", () => {
    assert.equal(ApiStats.routeClass("get", "/api/v1/orders/cmx2fo1bp0011ygs3il3t0dg1/results?x=1"), "GET /orders/:id/results");
  });
  it("summary: 5xx are failures, 4xx are not; percentiles; old buckets drop out", () => {
    const s = new ApiStats(); const now = Date.now();
    for (let i = 0; i < 98; i++) s.record("POST", "/api/v1/orders", 201, 10 + i, now);
    s.record("POST", "/api/v1/orders", 422, 5, now); s.record("POST", "/api/v1/orders", 500, 900, now);
    const r = s.summary((k) => k === "POST /orders", 60, now);
    assert.deepEqual([r.requests, r.serverErrors, r.clientErrors, r.successRate], [100, 1, 1, 0.99]);
    assert.ok(r.p99Ms! >= 100);
    assert.equal(s.summary((k) => k === "POST /orders", 60, now + 2 * 3_600_000).requests, 0);
  });
  it("percentile of nothing is null", () => assert.equal(pct([], 90), null));
  it("all 20 section-43 indicators are defined once and no target claims validation", () => {
    assert.equal(SLI_DEFINITIONS.length, 20);
    assert.equal(new Set(SLI_DEFINITIONS.map((d) => d.id)).size, 20);
    assert.ok(SLI_DEFINITIONS.every((d) => d.targetValidated === false));
  });
});
