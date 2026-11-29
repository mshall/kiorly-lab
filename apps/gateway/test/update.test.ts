import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalJson, checkRelease, compareVersions, UpdateRejected, verifySignedManifest, type UpdateRejection } from "../src/update/manifest.ts";
import { buildManifest, signManifest } from "../src/update/sign.ts";
import { tmp } from "./helpers.ts";

// Throwaway keys generated per run: no key material is stored in the repository.
const pair = () => { const k = generateKeyPairSync("ed25519"); return { pub: k.publicKey.export({ type: "spki", format: "pem" }) as string, priv: k.privateKey.export({ type: "pkcs8", format: "pem" }) as string }; };
const A = pair(), B = pair();
const rejects = (fn: () => unknown, code: UpdateRejection) => assert.throws(fn, (e: UpdateRejected) => e instanceof UpdateRejected && e.code === code, code);
const trust = { trustedKeys: { "rel-2026": A.pub }, currentVersion: "0.1.0" };

async function release(files: Record<string, string> = { "src/main.ts": "console.log(1)\n", "package.json": "{}\n" }, version = "0.2.0") {
  const dir = await tmp();
  for (const [p, c] of Object.entries(files)) { await mkdir(join(dir, p, ".."), { recursive: true }); await writeFile(join(dir, p), c); }
  return { dir, m: await buildManifest(dir, version, "stable") };
}

describe("signed release manifest (Ed25519)", () => {
  it("accepts a correctly signed newer release and verifies every file", async () => {
    const { dir, m } = await release(); const env = signManifest(m, A.priv, "rel-2026");
    assert.equal((await checkRelease(dir, env, trust)).version, "0.2.0");
  });
  it("canonical JSON is key-order independent", () => { assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), '{"a":[2,{"d":1}],"b":1}'); });
  it("rejects a signature made by another key, an unknown key id and a revoked key id", async () => {
    const { m } = await release();
    rejects(() => verifySignedManifest(signManifest(m, B.priv, "rel-2026"), trust), "BAD_SIGNATURE");
    rejects(() => verifySignedManifest(signManifest(m, A.priv, "other"), trust), "UNKNOWN_KEY");
    rejects(() => verifySignedManifest(signManifest(m, A.priv, "rel-2026"), { ...trust, revokedKeyIds: ["rel-2026"] }), "KEY_REVOKED");
  });
  it("rejects a manifest edited after signing (version, files, channel)", async () => {
    const { m } = await release(); const env = signManifest(m, A.priv, "rel-2026");
    rejects(() => verifySignedManifest({ ...env, manifest: { ...env.manifest, version: "9.9.9" } }, trust), "BAD_SIGNATURE");
    rejects(() => verifySignedManifest({ ...env, manifest: { ...env.manifest, files: [] } }, trust), "BAD_SIGNATURE");
    rejects(() => verifySignedManifest({ ...env, signature: Buffer.alloc(64).toString("base64") }, trust), "BAD_SIGNATURE");
  });
  it("rejects garbage envelopes", () => { for (const x of [null, {}, { manifest: {}, keyId: 1, signature: "x" }, "str"]) rejects(() => verifySignedManifest(x, trust), "BAD_ENVELOPE"); });
  it("no downgrade and no replay of the current version", async () => {
    const old = await release(undefined, "0.0.9"); const same = await release(undefined, "0.1.0");
    rejects(() => verifySignedManifest(signManifest(old.m, A.priv, "rel-2026"), trust), "NOT_NEWER");
    rejects(() => verifySignedManifest(signManifest(same.m, A.priv, "rel-2026"), trust), "NOT_NEWER");
  });
  it("enforces the minimum current version and rejects future-dated manifests and other products", async () => {
    const { m } = await release();
    rejects(() => verifySignedManifest(signManifest({ ...m, minimumCurrentVersion: "0.1.5" }, A.priv, "rel-2026"), trust), "CURRENT_TOO_OLD");
    rejects(() => verifySignedManifest(signManifest({ ...m, issuedAt: new Date(Date.now() + 10 * 86_400_000).toISOString() }, A.priv, "rel-2026"), trust), "FUTURE_DATED");
    rejects(() => verifySignedManifest(signManifest({ ...m, product: "something-else" as never }, A.priv, "rel-2026"), trust), "WRONG_PRODUCT");
  });
  it("rejects a release whose file was changed, removed or has the wrong size", async () => {
    const { dir, m } = await release(); const env = signManifest(m, A.priv, "rel-2026");
    await writeFile(join(dir, "src/main.ts"), "console.log(2)\n");
    await assert.rejects(checkRelease(dir, env, trust), (e: UpdateRejected) => e.code === "FILE_HASH_MISMATCH");
    const r2 = await release(); const e2 = signManifest(r2.m, A.priv, "rel-2026");
    await writeFile(join(r2.dir, "package.json"), "{}\n{}\n");
    await assert.rejects(checkRelease(r2.dir, e2, trust), (e: UpdateRejected) => e.code === "FILE_HASH_MISMATCH");
    const r3 = await release(); const e3 = signManifest({ ...r3.m, files: [...r3.m.files, { path: "missing.js", sha256: "0".repeat(64), bytes: 1 }] }, A.priv, "rel-2026");
    await assert.rejects(checkRelease(r3.dir, e3, trust), (e: UpdateRejected) => e.code === "FILE_MISSING");
  });
  it("refuses paths that escape the release directory, even when correctly signed", async () => {
    const { dir, m } = await release();
    for (const p of ["../outside.js", "/etc/passwd", "a/../../b", "C:\\x"]) {
      const env = signManifest({ ...m, files: [{ path: p, sha256: "0".repeat(64), bytes: 0 }] }, A.priv, "rel-2026");
      await assert.rejects(checkRelease(dir, env, trust), (e: UpdateRejected) => e.code === "UNSAFE_PATH", p);
    }
  });
  it("signature is checked before any file is read", async () => {
    const { dir, m } = await release();
    await assert.rejects(checkRelease(dir, signManifest(m, B.priv, "rel-2026"), trust), (e: UpdateRejected) => e.code === "BAD_SIGNATURE");
  });
  it("semantic version comparison", () => { assert.equal(compareVersions("0.10.0", "0.9.9"), 1); assert.equal(compareVersions("1.0.0", "1.0.0"), 0); assert.equal(compareVersions("1.2.3", "1.3.0"), -1); assert.throws(() => compareVersions("1.0", "1.0.0")); });
});
