/**
 * AH-C4 / V20.2 s11: the last-known-good cache (flag-lkg.ts) and the stale bound (flag-stale-bound.ts) act as ONE mechanism.
 * Offline, synthetic signed snapshots; no real flag read or flipped. Founder policy under test: a flag an administrator switched OFF never turns
 * ON by itself (outage, lapsed expiry, restart); launch-locked flags keep their protective hold; ordinary flags keep the code default ON.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signSnapshot } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";
import { resolveMaxStaleMs } from "./flag-stale-bound";

const SECRET = "synthetic-secret";
const HOUR = 3_600_000;
const SATISFIED = "lab.continuity_events"; // launch-locked, gate satisfied
const UNSATISFIED = "lab.identity_events"; // launch-locked, gate not satisfied
const ORDINARY = "lab.home_collection"; // ordinary, switched OFF by an administrator
const TIMEBOXED = "lab.kiorly_bookings"; // ordinary, OFF with an expiry that lapsed after the last confirmation
const mk = (confirmedAgoH: number) => {
  const b = {
    product: "kiorly-lab", version: 4, generatedAt: "2026-12-24T10:00:00.000Z",
    flags: [
      { key: SATISFIED, class: "Launch-locked", scopes: ["global"], dependsOn: [], launchLocked: true, gateSatisfied: true, values: {} },
      { key: UNSATISFIED, class: "Launch-locked", scopes: ["global"], dependsOn: [], launchLocked: true, gateSatisfied: false, values: {} },
      { key: ORDINARY, class: "Module", scopes: ["global"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: { global: "OFF" } },
      { key: TIMEBOXED, class: "Module", scopes: ["global"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: { global: "OFF" }, expiresAt: new Date(Date.now() - (confirmedAgoH - 1) * HOUR).toISOString() },
    ],
  };
  return { ...b, signature: signSnapshot(SECRET, b as never) };
};
const restored = async (ageHours: number) => {
  const row = { body: mk(ageHours), etag: '"v"', fetchedAt: new Date(Date.now() - ageHours * HOUR) };
  const s = new FeatureFlagsService({ flagSnapshotCache: { findUnique: async () => row, upsert: async () => ({}) } } as never);
  await s.loadPersisted();
  return s;
};

describe("LKG and stale bound compose", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.KIORLY_FLAGS_URL = "http://localhost:4000/api/v1/control/v1/flags/snapshot";
    process.env.KIORLY_PRODUCT_KEY = "k";
    process.env.KIORLY_PRODUCT_SECRET = SECRET;
    for (const k of ["KIORLY_FLAGS_MAX_STALE_MS", "KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS", "KIORLY_FLAGS_LKG_MAX_AGE_MS", "FLAGS_POLL_ENABLED"]) delete process.env[k];
  });
  afterEach(() => { process.env = { ...saved }; });

  it("resolveMaxStaleMs: explicit value wins, 0 or invalid means no bound, unset takes the default, no control plane means none", () => {
    assert.equal(resolveMaxStaleMs(undefined, 5), 5);
    assert.equal(resolveMaxStaleMs("  ", 5), 5);
    assert.equal(resolveMaxStaleMs("0", 5), null);
    assert.equal(resolveMaxStaleMs("nope", 5), null);
    assert.equal(resolveMaxStaleMs("9", 5), 9);
    assert.equal(resolveMaxStaleMs("9", 5, false), null);
    assert.equal(resolveMaxStaleMs(undefined, null), null);
  });

  it("polling on, nothing else set: 24 h LKG bound; after it launch-locked close, an administrator OFF stays OFF, ordinary flags keep serving", async () => {
    process.env.FLAGS_POLL_ENABLED = "true";
    const s = await restored(30);
    assert.equal(s.cacheState(), "EXPIRED");
    assert.equal(s.isEnabled(SATISFIED), false);
    assert.equal(s.isEnabled(UNSATISFIED), false);
    assert.equal(s.isEnabled(ORDINARY), false);
  });

  it("polling on and inside the bound: unchanged", async () => {
    process.env.FLAGS_POLL_ENABLED = "true";
    const s = await restored(2);
    assert.equal(s.isEnabled(SATISFIED), true);
    assert.equal(s.isEnabled(ORDINARY), false);
  });

  it("the opt-in extension keeps an already-satisfied launch-locked flag open past the LKG bound, never an unsatisfied one, then closes it", async () => {
    process.env.FLAGS_POLL_ENABLED = "true";
    process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
    const mid = await restored(30);
    assert.equal(mid.isEnabled(SATISFIED), true);
    assert.equal(mid.isEnabled(UNSATISFIED), false);
    assert.equal(mid.isEnabled(ORDINARY), false);
    const old = await restored(80);
    assert.equal(old.isEnabled(SATISFIED), false);
  });

  it("a time-boxed OFF whose expiry lapsed while the cache could not be confirmed stays OFF (never silently re-enabled), stale or expired", async () => {
    process.env.FLAGS_POLL_ENABLED = "true";
    const stale = await restored(3); // inside the bound, restored row is unconfirmed until a refresh succeeds
    assert.equal(stale.isEnabled(TIMEBOXED), false);
    const expired = await restored(40);
    assert.equal(expired.isEnabled(TIMEBOXED), false);
  });

  it("an explicit 0 disables the bound even while polling: launch-locked state is kept as last known, OFFs stay OFF", async () => {
    process.env.FLAGS_POLL_ENABLED = "true";
    process.env.KIORLY_FLAGS_MAX_STALE_MS = "0";
    const s = await restored(400);
    assert.equal(s.isEnabled(SATISFIED), true);
    assert.equal(s.isEnabled(ORDINARY), false);
    assert.equal(s.isEnabled(TIMEBOXED), false);
  });

  it("polling off and nothing set: nothing is expected to refresh the cache, so it is served as is (OFFs stay OFF)", async () => {
    const s = await restored(400);
    assert.equal(s.isEnabled(SATISFIED), true);
    assert.equal(s.isEnabled(ORDINARY), false);
  });
});
