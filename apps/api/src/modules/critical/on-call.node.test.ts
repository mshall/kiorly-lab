import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isOnCallNow } from "./on-call.service";

describe("on-call schedule (UTC)", () => {
  const at = (iso: string) => new Date(iso);
  it("no restriction means always", () => assert.equal(isOnCallNow({ daysOfWeek: [], startHour: null, endHour: null }, at("2026-12-02T03:00:00Z")), true));
  it("a day-time window", () => {
    const c = { daysOfWeek: [], startHour: 8, endHour: 16 };
    assert.equal(isOnCallNow(c, at("2026-12-02T08:00:00Z")), true);
    assert.equal(isOnCallNow(c, at("2026-12-02T16:00:00Z")), false, "end is exclusive");
    assert.equal(isOnCallNow(c, at("2026-12-02T07:59:00Z")), false);
  });
  it("listed days only (0 = Sunday); 2 Dec 2026 is a Wednesday", () => {
    assert.equal(isOnCallNow({ daysOfWeek: [3], startHour: null, endHour: null }, at("2026-12-02T12:00:00Z")), true);
    assert.equal(isOnCallNow({ daysOfWeek: [0, 6], startHour: null, endHour: null }, at("2026-12-02T12:00:00Z")), false);
  });
  it("a night shift wraps midnight and the morning part belongs to the previous listed day", () => {
    const c = { daysOfWeek: [3], startHour: 20, endHour: 6 }; // Wednesday night
    assert.equal(isOnCallNow(c, at("2026-12-02T22:00:00Z")), true, "Wednesday 22:00");
    assert.equal(isOnCallNow(c, at("2026-12-03T05:00:00Z")), true, "Thursday 05:00 is still Wednesday's shift");
    assert.equal(isOnCallNow(c, at("2026-12-02T05:00:00Z")), false, "Wednesday 05:00 belongs to Tuesday's shift");
    assert.equal(isOnCallNow(c, at("2026-12-03T22:00:00Z")), false, "Thursday 22:00");
  });
});
