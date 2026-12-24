/**
 * AH-C4 G3: the snapshot consumer accepts only signed bodies and trusts a persisted copy only when its signature verifies.
 * Offline (stubbed fetch and Prisma), synthetic data only.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signSnapshot } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";

const SECRET = "synthetic-secret";
const body = (version: number, flags: object[] = [{ key: "lab.module", values: { global: "OFF" } }]) => ({ product: "kiorly-lab", version, generatedAt: "2026-12-24T10:00:00.000Z", flags });
const signedBody = (version: number, secret = SECRET, flags?: object[]) => { const b = body(version, flags); return { ...b, signature: signSnapshot(secret, b as never) }; };
const respond = (b: unknown) => (async () => new Response(JSON.stringify(b), { status: 200, headers: { etag: '"v"' } })) as typeof fetch;
const withPrisma = (row: unknown) => ({ flagSnapshotCache: { findUnique: async () => row, upsert: async () => ({}) } }) as never;

describe("AH-C4 G3 pharmacy snapshot signature", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.KIORLY_FLAGS_URL = "http://localhost:4000/api/v1/control/v1/flags/snapshot";
    process.env.KIORLY_PRODUCT_KEY = "k";
    process.env.KIORLY_PRODUCT_SECRET = SECRET;
  });
  afterEach(() => { process.env = { ...saved }; });

  it("accepts a correctly signed body", async () => {
    const s = new FeatureFlagsService();
    assert.equal(await s.refresh(respond(signedBody(3))), "updated");
    assert.equal(s.getSnapshotVersion(), 3);
    assert.equal(s.rejectedSnapshots, 0);
  });

  it("rejects an unsigned body and keeps the last good snapshot", async () => {
    const s = new FeatureFlagsService();
    await s.refresh(respond(signedBody(3)));
    assert.equal(await s.refresh(respond(body(4))), "failed");
    assert.equal(s.getSnapshotVersion(), 3);
    assert.equal(s.rejectedSnapshots, 1);
  });

  it("rejects a wrong-secret and a tampered body", async () => {
    const s = new FeatureFlagsService();
    assert.equal(await s.refresh(respond(signedBody(5, "other-secret"))), "failed");
    const t = { ...signedBody(6), version: 99 };
    assert.equal(await s.refresh(respond(t)), "failed");
    assert.equal(s.getSnapshotVersion(), null);
    assert.equal(s.rejectedSnapshots, 2);
  });

  it("an injected unsigned gate-open body cannot open a launch-locked flag", async () => {
    const s = new FeatureFlagsService();
    const inj = body(7, [{ key: "kiorly.comms_ingress", launchLocked: true, gateSatisfied: true }]);
    assert.equal(await s.refresh(respond(inj)), "failed");
    assert.equal(s.isEnabled("kiorly.comms_ingress"), false);
  });

  it("restores a persisted copy whose signature verifies", async () => {
    const s = new FeatureFlagsService(withPrisma({ body: signedBody(8), etag: '"v8"' }));
    await s.loadPersisted();
    assert.equal(s.getSnapshotVersion(), 8);
  });

  it("ignores an unsigned, tampered or wrong-secret persisted copy (starts cold)", async () => {
    for (const row of [body(9), { ...signedBody(9), version: 10 }, signedBody(9, "other-secret")]) {
      const s = new FeatureFlagsService(withPrisma({ body: row, etag: '"x"' }));
      await s.loadPersisted();
      assert.equal(s.getSnapshotVersion(), null);
      assert.equal(s.rejectedSnapshots, 1);
    }
  });

  it("D-PHA-1 (accepted): without a configured secret the persisted copy cannot be checked and is ignored (starts cold; it used to be kept unverified)", async () => {
    delete process.env.KIORLY_PRODUCT_SECRET;
    const s = new FeatureFlagsService(withPrisma({ body: body(11), etag: null }));
    await s.loadPersisted();
    assert.equal(s.getSnapshotVersion(), null);
  });
});
