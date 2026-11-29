import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { attest, attestationMatches, formatShortCode, isVerificationRef, newShortCode, newVerificationRef, normalizeShortCode, sameSha256 } from "./report-verification";

const KEY = "unit-test-attestation-key-0123456789abcdef";
const base = { reportId: "rep_abc", orgId: "org1", orderId: "ord1", version: 2, contentHash: "a".repeat(64), signedAt: new Date("2026-11-30T10:00:00.000Z") };

describe("ADR-064 report verification primitives", () => {
  it("refs are opaque, 24 chars, unique and never derived from ids", () => {
    const a = newVerificationRef(), b = newVerificationRef();
    assert.ok(isVerificationRef(a)); assert.notEqual(a, b);
    assert.equal(a.length, 24);
    assert.ok(!isVerificationRef("rep_" + "a".repeat(24))); assert.ok(!isVerificationRef("short")); assert.ok(!isVerificationRef(a + "x")); assert.ok(!isVerificationRef("a".repeat(23) + "!"));
  });
  it("short codes: 16 Crockford chars, formatted in groups of 4, tolerant typing, look-alikes mapped, junk refused", () => {
    const c = newShortCode();
    assert.match(c, /^[0-9A-HJKMNP-TV-Z]{16}$/);
    const f = formatShortCode(c);
    assert.match(f, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    assert.equal(normalizeShortCode(f.toLowerCase()), c);
    assert.equal(normalizeShortCode(f.replace(/-/g, " ")), c);
    assert.equal(normalizeShortCode("0000-0000-0000-000O"), "0000000000000000");
    assert.equal(normalizeShortCode("IIII-LLLL-1111-1111"), "1111111111111111");
    assert.equal(normalizeShortCode("UUUU-UUUU-UUUU-UUUU"), null, "U is not in the alphabet");
    assert.equal(normalizeShortCode("1234"), null);
    assert.equal(new Set(Array.from({ length: 200 }, newShortCode)).size, 200);
  });
  it("attestation binds identity, order, version, hash and time; any change breaks it", () => {
    const a = attest(base, KEY);
    assert.ok(attestationMatches(base, a, KEY));
    for (const m of [{ reportId: "rep_x" }, { orgId: "o2" }, { orderId: "o2" }, { version: 3 }, { contentHash: "b".repeat(64) }, { signedAt: new Date("2026-11-30T10:00:01.000Z") }]) assert.ok(!attestationMatches({ ...base, ...m }, a, KEY), JSON.stringify(m));
    assert.ok(!attestationMatches(base, a, KEY + "x"), "another key");
    assert.ok(!attestationMatches(base, a.slice(0, -1), KEY), "truncated");
    assert.ok(!attestationMatches(base, "", KEY));
  });
  it("sameSha256 is case-insensitive, constant-time and refuses malformed input", () => {
    const h = "ab".repeat(32);
    assert.ok(sameSha256(h, h.toUpperCase()));
    assert.ok(!sameSha256(h, "cd".repeat(32)));
    assert.ok(!sameSha256(h, h.slice(1))); assert.ok(!sameSha256("zz".repeat(32), h)); assert.ok(!sameSha256("", ""));
  });
});
