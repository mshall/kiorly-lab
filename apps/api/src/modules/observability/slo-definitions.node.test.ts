import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ROUTE_CLASSES, classOf } from "./slo-definitions";
import { requestStats } from "@kiorly/engines";
const { ApiStats } = requestStats;
import { SloStateService } from "./slo-state.service";

describe("E50 route classes and SLO state", () => {
  it("every route belongs to exactly one class; health and ops are excluded; writes and reads of clinical data split", () => {
    const cases: [string, string | null][] = [
      ["POST /orders", "clinical_write"], ["GET /orders/:id", "clinical_read"], ["POST /results/:id/tech-validate", "clinical_write"], ["GET /patients", "clinical_read"],
      ["POST /invoices/:id/payments", "billing"], ["GET /reconciliation/statements", "billing"], ["GET /exports/orders.csv", "billing"],
      ["POST /integration/v1/orders", "machine_api"], ["POST /analyzers/ingest", "machine_api"], ["POST /analyzers/gateway/ingest", "machine_api"], ["POST /webhooks/providers/:kind", "machine_api"],
      ["GET /public/reports/:token", "public_links"], ["GET /settings", "other"], ["GET /auth/me", "other"],
      ["GET /health/live", null], ["GET /ops/slo", null],
    ];
    for (const [k, c] of cases) assert.equal(classOf(k), c, k);
    assert.equal(new Set(ROUTE_CLASSES.map((c) => c.id)).size, ROUTE_CLASSES.length);
  });
  it("latency counts use the 500 ms threshold and the Prometheus text is well formed", () => {
    const s = new ApiStats(); const now = Date.now();
    for (let i = 0; i < 100; i++) s.record("GET", "/api/v1/orders", 200, i < 90 ? 100 : 900, now - 60_000);
    assert.deepEqual(s.latencyCounts((k) => k === "GET /orders", 500, 60, now), { good: 90, total: 100 });
    const svc = new SloStateService({} as never);
    const text = svc.toPrometheus([{ id: "clinical_read.latency_p95", kind: "latency_p95", routeClass: "clinical_read", target: 0.95, thresholdMs: 500, status: "BREACH", sli: 0.9, samples: 100, burn: { m5: 2, m30: 2, h1: 2 }, alert: { severity: "TICKET", reason: "x" } }]);
    assert.match(text, /# TYPE kiorly_lab_slo_sli gauge/);
    assert.match(text, /kiorly_lab_slo_sli\{slo="clinical_read.latency_p95",class="clinical_read",kind="latency_p95"\} 0.9/);
    assert.match(text, /kiorly_lab_slo_burn_rate\{slo="clinical_read.latency_p95",class="clinical_read",kind="latency_p95",window="h1"\} 2/);
    assert.match(text, /kiorly_lab_slo_breach\{[^}]*\} 1/);
    assert.match(text, /kiorly_lab_slo_alert\{[^}]*\} 1/);
    for (const line of text.trim().split("\n")) assert.match(line, /^(# (HELP|TYPE) \S+ .+|[a-z_]+\{[^}]*\} -?[0-9.e+-]+)$/);
  });
});
