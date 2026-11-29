import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { open, seal, SealError } from "../src/core/seal.ts";
import { decodeKey, envKeyProvider, generateKey, keychainKeyProvider, KeyUnavailableError, resolveKeyProvider } from "../src/core/keyprovider.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newKey, tmp } from "./helpers.ts";

describe("AES-256-GCM seal", () => {
  it("round-trips and never contains the plaintext", () => {
    const k = newKey(); const pt = Buffer.from("MSH|^~\\&|SYN patient Synthetic^Patient");
    const blob = seal(k, pt, "slot-1");
    assert.equal(blob.includes(Buffer.from("Synthetic")), false);
    assert.deepEqual(open(k, blob, "slot-1"), pt);
  });
  it("uses a fresh IV per call", () => { const k = newKey(); assert.notDeepEqual(seal(k, Buffer.from("a"), "x"), seal(k, Buffer.from("a"), "x")); });
  it("rejects a wrong key, wrong slot, tampered ciphertext, tampered tag and truncation", () => {
    const k = newKey(); const blob = seal(k, Buffer.from("secret"), "slot");
    assert.throws(() => open(newKey(), blob, "slot"), SealError);
    assert.throws(() => open(k, blob, "other-slot"), SealError);
    const t1 = Buffer.from(blob); t1[t1.length - 1] ^= 1; assert.throws(() => open(k, t1, "slot"), SealError);
    const t2 = Buffer.from(blob); t2[15] ^= 1; assert.throws(() => open(k, t2, "slot"), SealError);
    assert.throws(() => open(k, blob.subarray(0, 20), "slot"), SealError);
  });
  it("refuses keys that are not 32 bytes", () => { assert.throws(() => seal(Buffer.alloc(16), Buffer.from("x"), "a"), SealError); });
});

describe("key providers", () => {
  it("reads a 32-byte base64 key from the environment", async () => {
    const k = generateKey();
    assert.equal((await envKeyProvider({ KIORLY_GATEWAY_QUEUE_KEY: k }).getKey()).length, 32);
  });
  it("reads the key from a credential file (systemd LoadCredential, Docker secret)", async () => {
    const dir = await tmp(); const k = generateKey(); const f = join(dir, "queue-key"); await writeFile(f, k + "\n");
    assert.equal((await envKeyProvider({ KIORLY_GATEWAY_QUEUE_KEY_FILE: f }).getKey()).toString("base64"), k);
    await assert.rejects(envKeyProvider({ KIORLY_GATEWAY_QUEUE_KEY_FILE: join(dir, "missing") }).getKey(), KeyUnavailableError);
    await writeFile(f, "short"); await assert.rejects(envKeyProvider({ KIORLY_GATEWAY_QUEUE_KEY_FILE: f }).getKey(), KeyUnavailableError);
  });
  it("fails closed: no key, short key", async () => {
    await assert.rejects(envKeyProvider({}).getKey(), KeyUnavailableError);
    assert.throws(() => decodeKey(Buffer.alloc(8).toString("base64")), KeyUnavailableError);
  });
  it("reads from the macOS and Linux keychains through the right command", async () => {
    const k = generateKey(); const calls: string[][] = [];
    const exec = async (c: string, a: string[]) => { calls.push([c, ...a]); return k + "\n"; };
    assert.equal((await keychainKeyProvider({ platform: "darwin", exec }).getKey()).toString("base64"), k);
    assert.equal((await keychainKeyProvider({ platform: "linux", exec }).getKey()).toString("base64"), k);
    assert.equal(calls[0][0], "security"); assert.equal(calls[1][0], "secret-tool");
  });
  it("keychain: missing entry and unsupported platform are errors, never a plaintext fallback", async () => {
    await assert.rejects(keychainKeyProvider({ platform: "darwin", exec: async () => { throw new Error("not found"); } }).getKey(), KeyUnavailableError);
    await assert.rejects(keychainKeyProvider({ platform: "win32" }).getKey(), /not supported/);
  });
  it("auto prefers the environment, then the keychain", async () => {
    const k1 = generateKey(), k2 = generateKey();
    assert.equal((await resolveKeyProvider("auto", { KIORLY_GATEWAY_QUEUE_KEY: k1 }, async () => k2).getKey()).toString("base64"), k1);
    const kc = resolveKeyProvider("auto", {}, async () => k2);
    // exec is only honoured on supported platforms; on others the error is the documented one
    if (process.platform === "darwin" || process.platform === "linux") assert.equal((await kc.getKey()).toString("base64"), k2);
  });
});
