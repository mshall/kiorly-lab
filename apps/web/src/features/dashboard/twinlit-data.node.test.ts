import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { twinlitOptions, type DashSnapshot, type DashTrend } from "./twinlit-data";

const t = (k: string, v?: Record<string, string | number>) => `${k}${v ? JSON.stringify(v) : ""}`;
const snap: DashSnapshot = { ordersByStatus: { RELEASED: 9, IN_LAB: 4, DRAFT: 0 }, openQcBlocks: 1, openCriticalAlerts: 2, resultsAwaitingTechValidation: 3, resultsAwaitingMedicalValidation: 2, signedNotReleased: 5, tat: { total: 10, ok: 4, atRisk: 1, breached: 2, doneOnTime: 2, doneLate: 1 } };
const trend: DashTrend = { days: 3, labels: ["2026-12-15", "2026-12-16", "2026-12-17"], orders: [4, 0, 6], previous: [2, 2, 1] };
const o = (s = snap, tr = trend) => twinlitOptions(s, tr, t, "en") as any;

describe("Twinlit dashboard options from real figures", () => {
  it("uses the real series, shows real figures only (live: false), one side", () => {
    const x = o();
    assert.equal(x.live, false); assert.equal(x.single, true);
    assert.deepEqual(x.data.kpi.life.series, [4, 0, 6]); assert.deepEqual(x.data.kpi.life.compare, [2, 2, 1]);
    assert.equal(x.data.kpi.life.value, 10); assert.equal(x.data.kpi.life.delta, "+100%"); assert.equal(x.data.kpi.life.good, true);
    assert.equal(x.data.kpi.life.breakdown[0][1], "6", "today"); assert.equal(x.data.kpi.life.breakdown[1][1], "0", "a quiet day is a real zero");
    assert.equal(x.data.kpi.life.labels.length, 3);
  });
  it("turnaround on target is done-on-time plus ok over all tracked; none tracked is stated, not 100%", () => {
    assert.equal(o().data.gauge.life.value, 60);
    const none = o({ ...snap, tat: { total: 0, ok: 0, atRisk: 0, breached: 0, doneOnTime: 0, doneLate: 0 } });
    assert.equal(none.data.gauge.life.value, 0); assert.equal(none.data.gauge.life.label, "dash.tw.noTests");
  });
  it("no previous period gives no percentage rather than a made-up one", () => {
    assert.equal(o(snap, { ...trend, previous: [0, 0, 0] }).data.kpi.life.delta, "–");
  });
  it("attention counts critical alerts plus QC blocks; the feed lists real statuses only, largest first, none with zero", () => {
    const x = o();
    assert.equal(x.data.alert.life.big, "3");
    assert.deepEqual(x.data.feed.life.items.map((i: any) => [i.title, i.time]), [["status.RELEASED", "9"], ["status.IN_LAB", "4"]]);
  });
  it("the three unused slots are hidden and carry no text", () => {
    const x = o();
    assert.deepEqual(x.hide, ["rings", "range", "sleep"]);
    assert.equal(x.data.rings.life.items.length, 0);
  });
  it("a note says where the figures come from", () => { assert.equal(o().note, "dash.tw.note"); assert.ok(o().label); });
});
