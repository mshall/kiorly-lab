import { test } from "node:test";
import assert from "node:assert/strict";
import type { fiActionCenter, fiMetrics } from "@kiorex/engines";
import { alreadyCounted, briefingPeriod, simulateFromRecords } from "./fi.planning";

const action = (id: string, status: string, ...ids: string[]) => ({ id, status, measurement: { sources: ids.map((sourceId) => ({ sourceType: "invoice", sourceId })) } }) as unknown as fiActionCenter.ActionItem;

test("a source record counts toward one verified action only", () => {
  const second = action("b", "MEASURED", "i2", "i1");
  assert.equal(alreadyCounted(second, [action("a", "VERIFIED", "i1"), second]), "a");
  assert.equal(alreadyCounted(second, [action("a", "COMPENSATED", "i1"), second]), null, "a compensated result no longer counts");
  assert.equal(alreadyCounted(second, [action("a", "VERIFIED", "i9"), second]), null);
});

test("a briefing covers complete days only", () => {
  assert.deepEqual(briefingPeriod("daily", "2026-03-01"), { from: "2026-02-28", to: "2026-02-28" });
  assert.deepEqual(briefingPeriod("weekly", "2026-03-01"), { from: "2026-02-22", to: "2026-02-28" });
});

test("incomplete cost records give no variable cost, and bad input is refused", () => {
  const scope = { orgRef: "o", currency: "EGP", from: "2026-03-01", to: "2026-03-10" };
  const facts = [{ kind: "REVENUE_BOOKED", amountMinor: 10_000, currency: "EGP" }] as unknown as fiMetrics.FiFact[];
  const full = { status: "complete", asOf: "2026-03-10" } as const;
  const r = simulateFromRecords({ facts, coverage: { REVENUE_BOOKED: full, DISCOUNT: full, DIRECT_COST: { status: "partial", asOf: "2026-03-10" } } }, scope, { change: { type: "PRICE", priceMinor: 12_000 }, assumptions: { capacityUnits: 5, noShowBps: 0, fixedCostMinor: 0 } });
  assert.deepEqual([r.status, r.missing, r.baselineSources.variableCostPerUnitMinor, r.baselineInputs.periodDays], ["UNSUPPORTED", ["variableCostPerUnitMinor"], "UNKNOWN", 10]);
  for (const bad of [{ change: { type: "MAGIC" } }, { change: { type: "PRICE", priceMinor: "12" } }, { change: { type: "NO_SHOW", noShowBps: 1 }, assumptions: { capacityUnits: -1 } }]) {
    assert.throws(() => simulateFromRecords({ facts, coverage: {} }, scope, bad), RangeError);
  }
});
