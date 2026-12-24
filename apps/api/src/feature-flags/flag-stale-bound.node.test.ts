/**
 * AH-C4 G4: opt-in staleness bound and launch-locked hold (Lab). With the env vars unset behaviour is unchanged.
 * Offline (stubbed Prisma and fetch), synthetic signed snapshots, no real flag read or flipped.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signSnapshot } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";
import { holdsFlagOff, parseGateSatisfiedMaxStaleMs, parseMaxStaleMs } from "./flag-stale-bound";

const SECRET = "synthetic-secret";
const HOUR = 3_600_000;
const SATISFIED = "lab.continuity_events"; // launch-locked, gate satisfied in the snapshot
const UNSATISFIED = "lab.identity_events"; // launch-locked, gate NOT satisfied
const ORDINARY = "lab.home_collection"; // not launch-locked, switched OFF in the snapshot
const mk = () => {
  const b = {
    product: "kiorly-lab", version: 3, generatedAt: "2026-12-24T10:00:00.000Z",
    flags: [
      { key: SATISFIED, class: "Launch-locked", scopes: ["global"], dependsOn: [], launchLocked: true, gateSatisfied: true, values: {} },
      { key: UNSATISFIED, class: "Launch-locked", scopes: ["global"], dependsOn: [], launchLocked: true, gateSatisfied: false, values: {} },
      { key: ORDINARY, class: "Module", scopes: ["global"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: { global: "OFF" } },
    ],
  };
  return { ...b, signature: signSnapshot(SECRET, b as never) };
};
const row = (ageHours: number, body: unknown = mk()) => ({ body, etag: '"v"', fetchedAt: new Date(Date.now() - ageHours * HOUR) });
const withPrisma = (r: unknown) => ({ flagSnapshotCache: { findUnique: async () => r, upsert: async () => ({}) } }) as never;
const restored = async (ageHours: number, body?: unknown) => { const s = new FeatureFlagsService(withPrisma(row(ageHours, body))); await s.loadPersisted(); return s; };

describe("AH-C4 G4 Lab stale bound", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.KIORLY_FLAGS_URL = "http://localhost:4000/api/v1/control/v1/flags/snapshot";
    process.env.KIORLY_PRODUCT_KEY = "k";
    process.env.KIORLY_PRODUCT_SECRET = SECRET;
    delete process.env.KIORLY_FLAGS_MAX_STALE_MS;
    delete process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS;
  });
  afterEach(() => { process.env = { ...saved }; });

  it("default (nothing set): a 200 h old snapshot is served exactly as before", async () => {
    const s = await restored(200);
    assert.equal(s.cacheState(), "FRESH");
    assert.equal(s.isEnabled(SATISFIED), true);
    assert.equal(s.isEnabled(UNSATISFIED), false);
    assert.equal(s.isEnabled(ORDINARY), false); // last-known OFF persists
    assert.equal(s.meta().maxStaleSeconds, null);
  });

  it("base bound set: beyond it a launch-locked flag closes, even a satisfied one; ordinary flags and OFFs stay as last known", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    const s = await restored(30);
    assert.equal(s.cacheState(), "EXPIRED");
    assert.equal(s.isEnabled(SATISFIED), false);
    assert.equal(s.evaluate(SATISFIED).scope, "launch-locked");
    assert.equal(s.isEnabled(ORDINARY), false); // OFF persists
    assert.equal(s.isEnabled("lab.module"), true); // ordinary flag absent from snapshot: code default ON
  });

  it("base bound set, snapshot within it: unchanged", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    const s = await restored(2);
    assert.equal(s.cacheState(), "FRESH");
    assert.equal(s.isEnabled(SATISFIED), true);
  });

  it("extension set: an already-satisfied flag stays open past the base bound until the extended bound, then closes", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
    assert.equal((await restored(30)).isEnabled(SATISFIED), true);
    assert.equal((await restored(30)).meta().gateSatisfiedMaxStaleSeconds, 72 * 3600);
    assert.equal((await restored(80)).isEnabled(SATISFIED), false);
  });

  it("extension set: a gate-unsatisfied launch-locked flag stays closed", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
    assert.equal((await restored(30)).isEnabled(UNSATISFIED), false);
  });

  it("extension without a base bound does nothing", async () => {
    process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
    const s = await restored(200);
    assert.equal(s.cacheState(), "FRESH");
    assert.equal(s.meta().gateSatisfiedMaxStaleSeconds, null);
  });

  it("cold start (no cache) stays closed for launch-locked flags, ordinary default ON, with and without the extension", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
    const s = new FeatureFlagsService(withPrisma(null));
    await s.loadPersisted();
    assert.equal(s.cacheState(), "COLD");
    assert.equal(s.isEnabled(SATISFIED), false);
    assert.equal(s.isEnabled("lab.module"), true);
  });

  it("a forged or unsigned persisted copy is still ignored (cold), bound or not", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
    const { signature: _s, ...unsigned } = mk();
    for (const body of [unsigned, { ...mk(), version: 99 }]) {
      const s = await restored(30, body);
      assert.equal(s.cacheState(), "COLD");
      assert.equal(s.isEnabled(SATISFIED), false);
      assert.equal(s.rejectedSnapshots, 1);
    }
  });

  it("an unsigned fetched body is still rejected; a signed one refreshes the age", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    const s = await restored(30);
    const { signature: _s, ...unsigned } = mk();
    assert.equal(await s.refresh((async () => new Response(JSON.stringify(unsigned), { status: 200 })) as typeof fetch), "failed");
    assert.equal(s.cacheState(), "EXPIRED");
    assert.equal(await s.refresh((async () => new Response(JSON.stringify(mk()), { status: 200, headers: { etag: '"n"' } })) as typeof fetch), "updated");
    assert.equal(s.cacheState(), "FRESH");
    assert.equal(s.isEnabled(SATISFIED), true);
  });

  it("a 304 from the origin confirms the snapshot and refreshes the age", async () => {
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
    const s = await restored(30);
    assert.equal(await s.refresh((async () => new Response(null, { status: 304 })) as typeof fetch), "not-modified");
    assert.equal(s.cacheState(), "FRESH");
  });

  it("no control plane configured: never expires (unmanaged keeps its behaviour)", async () => {
    delete process.env.KIORLY_FLAGS_URL;
    process.env.KIORLY_FLAGS_MAX_STALE_MS = String(HOUR);
    const s = await restored(30);
    assert.equal(s.cacheState(), "FRESH");
    assert.equal(s.isEnabled(SATISFIED), true);
  });

  it("holdsFlagOff: MFA-gated and unsatisfied are never held open; invalid env values give no bound", () => {
    const base = { state: "EXPIRED" as const, ageMs: 30 * HOUR, extMs: 72 * HOUR };
    assert.equal(holdsFlagOff({ ...base, mfaGated: true, gateSatisfied: true }), true);
    assert.equal(holdsFlagOff({ ...base, mfaGated: false, gateSatisfied: false }), true);
    assert.equal(holdsFlagOff({ ...base, mfaGated: false, gateSatisfied: true }), false);
    assert.equal(holdsFlagOff({ ...base, ageMs: 80 * HOUR, mfaGated: false, gateSatisfied: true }), true);
    assert.equal(holdsFlagOff({ state: "FRESH", ageMs: 1, extMs: null, mfaGated: true, gateSatisfied: false }), false);
    for (const v of ["abc", "0", "-5", ""]) assert.equal(parseMaxStaleMs(v), null, v);
    assert.equal(parseMaxStaleMs(undefined), null);
    for (const v of ["abc", "0", String(24 * HOUR), String(HOUR)]) assert.equal(parseGateSatisfiedMaxStaleMs(v, 24 * HOUR), null, v);
    assert.equal(parseGateSatisfiedMaxStaleMs(String(72 * HOUR), null), null);
  });
});
