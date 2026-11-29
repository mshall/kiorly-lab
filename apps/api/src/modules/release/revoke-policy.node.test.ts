import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveRevokePolicy } from "./revoke-policy";

describe("revoke policy (ADR-066)", () => {
  it("default is two-person with 2+ signatories, single with a recorded exception otherwise", () => {
    assert.deepEqual(resolveRevokePolicy(null, 2), { mode: "TWO_PERSON", exception: false, exceptionCode: null });
    assert.deepEqual(resolveRevokePolicy(null, 5).mode, "TWO_PERSON");
    assert.deepEqual(resolveRevokePolicy(null, 1), { mode: "SINGLE", exception: true, exceptionCode: "SINGLE_SIGNATORY_LAB" });
    assert.equal(resolveRevokePolicy(null, 0).exception, true);
  });
  it("requiring a second signatory never makes a report irrevocable: degrades to a flagged single revoke", () => {
    assert.deepEqual(resolveRevokePolicy("REQUIRE_SECOND_SIGNATORY", 1), { mode: "SINGLE", exception: true, exceptionCode: "NO_SECOND_SIGNATORY" });
    assert.equal(resolveRevokePolicy("REQUIRE_SECOND_SIGNATORY", 3).mode, "TWO_PERSON");
  });
  it("an explicit single-signatory policy is flagged whenever a second person existed", () => {
    assert.deepEqual(resolveRevokePolicy("SINGLE_SIGNATORY", 4), { mode: "SINGLE", exception: true, exceptionCode: "POLICY_SINGLE_CHOSEN" });
    assert.equal(resolveRevokePolicy("SINGLE_SIGNATORY", 1).exceptionCode, "SINGLE_SIGNATORY_LAB");
  });
});
