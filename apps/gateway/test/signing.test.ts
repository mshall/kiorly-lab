import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canonical, sign, SignatureVerifier, signingSecret } from "../src/cloud/signing.ts";
import { sha256Hex } from "../src/core/hash.ts";

const KEY = "kxg_exampleexampleexampleexampleexampleexample";
const body = '{"instrumentId":"i","payload":"x"}';
describe("request signing", () => {
  it("verifies with the stored key hash as the secret", () => {
    const h = sign(KEY, "POST", "/api/v1/analyzers/gateway/ingest", body, 1_000_000_000_000);
    const v = new SignatureVerifier(300_000, () => 1_000_000_000_000);
    assert.deepEqual(v.verify(sha256Hex(KEY), "POST", "/api/v1/analyzers/gateway/ingest", body, h), { ok: true });
  });
  it("rejects a changed body, path, method or key", () => {
    const h = sign(KEY, "POST", "/p", body, 1_000_000_000_000); const now = () => 1_000_000_000_000;
    const t = (secret: string, m: string, p: string, b: string) => new SignatureVerifier(300_000, now).verify(secret, m, p, b, h);
    assert.equal((t(sha256Hex(KEY), "POST", "/p", body + " ") as { code: string }).code, "SIGNATURE_INVALID");
    assert.equal((t(sha256Hex(KEY), "POST", "/q", body) as { code: string }).code, "SIGNATURE_INVALID");
    assert.equal((t(sha256Hex(KEY), "GET", "/p", body) as { code: string }).code, "SIGNATURE_INVALID");
    assert.equal((t(sha256Hex(KEY + "x"), "POST", "/p", body) as { code: string }).code, "SIGNATURE_INVALID");
  });
  it("rejects stale and future timestamps", () => {
    const h = sign(KEY, "POST", "/p", body, 1_000_000_000_000);
    assert.equal((new SignatureVerifier(300_000, () => 1_000_000_400_000).verify(sha256Hex(KEY), "POST", "/p", body, h) as { code: string }).code, "SIGNATURE_STALE");
    assert.equal((new SignatureVerifier(300_000, () => 999_999_000_000).verify(sha256Hex(KEY), "POST", "/p", body, h) as { code: string }).code, "SIGNATURE_STALE");
  });
  it("rejects a replayed nonce but accepts a fresh one", () => {
    const now = () => 1_000_000_000_000; const v = new SignatureVerifier(300_000, now);
    const h = sign(KEY, "POST", "/p", body, now());
    assert.equal(v.verify(sha256Hex(KEY), "POST", "/p", body, h).ok, true);
    assert.equal((v.verify(sha256Hex(KEY), "POST", "/p", body, h) as { code: string }).code, "NONCE_REPLAY");
    assert.equal(v.verify(sha256Hex(KEY), "POST", "/p", body, sign(KEY, "POST", "/p", body, now())).ok, true);
  });
  it("rejects missing or malformed headers", () => {
    const v = new SignatureVerifier();
    assert.equal((v.verify("s", "POST", "/p", "", {}) as { code: string }).code, "SIGNATURE_MALFORMED");
    assert.equal((v.verify("s", "POST", "/p", "", { "x-gateway-timestamp": "abc", "x-gateway-nonce": "n", "x-gateway-signature": "v1=a" }) as { code: string }).code, "SIGNATURE_MALFORMED");
  });
  it("signing material is derived, canonical form is stable, nonces are unique", () => {
    assert.equal(signingSecret(KEY), sha256Hex(KEY));
    assert.equal(canonical("post", "/p", "1", "n", "b").split("\n")[1], "POST");
    assert.notEqual(sign(KEY, "POST", "/p", "")["x-gateway-nonce"], sign(KEY, "POST", "/p", "")["x-gateway-nonce"]);
  });
});
