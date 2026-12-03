import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RAW_VALUE } from "./raw-value";

describe("raw result value guard for notification and push parameters", () => {
  it("refuses a number with a result unit and lets opaque ids through", () => {
    for (const v of ["7 mmol/L", "650 mg/dL", "12.5 g/dL", "5.2 x10^9/L", "WBC 5.2x10^9/L", "glucose 7mmol"]) assert.ok(RAW_VALUE.test(v), v);
    // cuids are lower-case letters and digits: "5x10" or "3mmol" inside one is not a value (a critical alert failed with a 500 on such an id)
    for (const v of ["cmx80ab5x10cd9", "ckz3mmolq8", "cm9mg5dlx", "ORD-26-00650", "LAB-2026-000650"]) assert.ok(!RAW_VALUE.test(v), v);
  });
});
