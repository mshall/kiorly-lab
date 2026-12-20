import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readRedeemPatientRef } from "./kiorly-passport.client";

describe("redeem response patient ref reader", () => {
  it("prefers kiorlyPatientRef; the old key is read only by the TEMPORARY fallback", () => {
    assert.equal(readRedeemPatientRef({ kiorlyPatientRef: "kxpr_new", kiorexPatientRef: "kxpr_old" }), "kxpr_new");
    assert.equal(readRedeemPatientRef({ kiorlyPatientRef: "kxpr_new" }), "kxpr_new");
    // TEMPORARY: removed with the marketplace redeem rename PR
    assert.equal(readRedeemPatientRef({ kiorexPatientRef: "kxpr_old" }), "kxpr_old");
  });
});
