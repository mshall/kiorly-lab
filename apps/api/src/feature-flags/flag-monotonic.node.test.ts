/**
 * V20.2 section 11 (founder policy): a flag an administrator switched OFF never turns back ON from an older signed snapshot (anti-rollback, monotonic versions).
 * Offline (stubbed Prisma and fetch), synthetic signed snapshots, no real flag read or flipped.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signSnapshot } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";

const SECRET = "synthetic-secret";
const ORDINARY = "lab.home_collection";
const snap = (version: number, off: boolean) => {
  const b = { product: "kiorly-lab", version, generatedAt: "2026-12-25T10:00:00.000Z", flags: [{ key: ORDINARY, class: "Module", scopes: ["global"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: off ? { global: "OFF" } : {} }] };
  return { ...b, signature: signSnapshot(SECRET, b as never) };
};
const serve = (b: () => unknown) => (async () => new Response(JSON.stringify(b()), { status: 200 })) as unknown as typeof fetch;

describe("V20.2 s11 monotonic snapshot versions (Lab)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.KIORLY_FLAGS_URL = "http://localhost:4000/api/v1/control/v1/flags/snapshot";
    process.env.KIORLY_PRODUCT_KEY = "k";
    process.env.KIORLY_PRODUCT_SECRET = SECRET;
    delete process.env.KIORLY_FLAGS_ACCEPT_VERSION_RESET;
  });
  afterEach(() => { process.env = { ...saved }; });

  it("an older, correctly signed snapshot is refused: the OFF stays, the counter moves, the last good copy is kept", async () => {
    const s = new FeatureFlagsService();
    let body = snap(8, true);
    assert.equal(await s.refresh(serve(() => body)), "updated");
    assert.equal(s.isEnabled(ORDINARY), false);
    body = snap(7, false);
    assert.equal(await s.refresh(serve(() => body)), "failed");
    assert.equal(s.getSnapshotVersion(), 8);
    assert.equal(s.meta().rejectedRollback, 1);
    assert.equal(s.isEnabled(ORDINARY), false);
  });

  it("an equal version is idempotent and a newer one lifts the OFF", async () => {
    const s = new FeatureFlagsService();
    let body = snap(8, true);
    assert.equal(await s.refresh(serve(() => body)), "updated");
    assert.equal(await s.refresh(serve(() => body)), "updated");
    assert.equal(s.meta().rejectedRollback, 0);
    body = snap(9, false);
    assert.equal(await s.refresh(serve(() => body)), "updated");
    assert.equal(s.isEnabled(ORDINARY), true);
  });

  it("rollback protection holds after a restart (the version comes from the verified persisted row)", async () => {
    const row = { body: snap(9, true), etag: '"v9"', fetchedAt: new Date() };
    const s = new FeatureFlagsService({ flagSnapshotCache: { findUnique: async () => row, upsert: async () => ({}) } } as never);
    await s.loadPersisted();
    assert.equal(await s.refresh(serve(() => snap(4, false))), "failed");
    assert.equal(s.getSnapshotVersion(), 9);
    assert.equal(s.isEnabled(ORDINARY), false);
  });

  it("the operator override KIORLY_FLAGS_ACCEPT_VERSION_RESET=kiorly-lab accepts a lower version; another product name does nothing", async () => {
    process.env.KIORLY_FLAGS_ACCEPT_VERSION_RESET = "kiorly-pharmacy";
    const a = new FeatureFlagsService();
    assert.equal(await a.refresh(serve(() => snap(8, true))), "updated");
    assert.equal(await a.refresh(serve(() => snap(1, false))), "failed");
    process.env.KIORLY_FLAGS_ACCEPT_VERSION_RESET = "kiorly-lab";
    const b = new FeatureFlagsService();
    assert.equal(await b.refresh(serve(() => snap(8, true))), "updated");
    assert.equal(await b.refresh(serve(() => snap(1, false))), "updated");
    assert.equal(b.getSnapshotVersion(), 1);
  });
});
