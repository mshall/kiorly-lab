import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PASSPORT_ERROR_CODES, draftToForm, extractToken, pollDelayMs } from "./kiorly-passport-scan";

describe("kiorex passport scan helpers", () => {
  it("accepts only token-shaped text", () => {
    assert.equal(extractToken("  kxhp1.mock.approve.p1_ab12  "), "kxhp1.mock.approve.p1_ab12");
    assert.equal(extractToken('"kxhp1.abcd.efgh"'), "kxhp1.abcd.efgh");
    for (const bad of ["", "hello", "https://x.test/kxhp1.abc", "kxrx1.token", "kxhp1.", "kxhp1.a b"]) assert.equal(extractToken(bad), null, bad);
  });
  it("poll delay is what the server asked for, clamped to 2 to 10 seconds", () => { assert.equal(pollDelayMs(3), 3000); assert.equal(pollDelayMs(0), 2000); assert.equal(pollDelayMs(99), 10000); assert.equal(pollDelayMs(undefined), 3000); });
  it("the draft fills only the granted fields", () => {
    assert.deepEqual(draftToForm({ fullName: "A B", dateOfBirth: "1990-01-01" }), { fullName: "A B", dateOfBirth: "1990-01-01" });
    assert.deepEqual(draftToForm({ fullName: "A B", phone: "+201000000101", sex: "F", nationalIdLast4: "1234" }), { fullName: "A B", phone: "+201000000101", sex: "F" });
  });
  it("every scan error code has an English and an Arabic message", () => {
    for (const l of ["en", "ar"]) {
      const d = JSON.parse(readFileSync(new URL(`../locales/${l}.json`, import.meta.url), "utf8")) as { errors: Record<string, string> };
      for (const c of PASSPORT_ERROR_CODES) assert.ok(d.errors[c], `${l}:${c}`);
    }
  });
});
