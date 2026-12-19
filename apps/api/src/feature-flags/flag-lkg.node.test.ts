import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { signSnapshot } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";
import { FLAG_DEFINITIONS } from "./feature-flag-keys";
import { degradedView, lkgBackoffMs, lkgPolicy, lkgState, readLkgStatus } from "./flag-lkg";

const PRODUCT = "kiorly-lab";
const SECRET = "lkg_test_secret";
type Def = { key: string; launchLocked?: boolean; dependsOn?: readonly string[] };
const defs = FLAG_DEFINITIONS as readonly Def[];
const LOCKED = defs.find((f) => f.launchLocked && !(f.dependsOn?.length))!.key;
const bare = new FeatureFlagsService();
/** Leaf flags (nothing depends on them) that are ON by default: safe to switch OFF in a snapshot without touching other decisions. */
const defaultOn = defs.filter((d) => !d.launchLocked && bare.isEnabled(d.key));
const LEAVES = defaultOn.filter((d) => !defaultOn.some((o) => o.dependsOn?.includes(d.key))).map((d) => d.key);
const [OFF_KEY, TIMED_KEY, ON_KEY] = [LEAVES[0]!, LEAVES[1]!, LEAVES[2]!];

const sign = (body: Record<string, unknown>) => ({ ...body, signature: signSnapshot(SECRET, body) });
const snapshot = (version: number, extra: Record<string, unknown>[] = [], gate = true) =>
  sign({
    product: PRODUCT, version, generatedAt: new Date().toISOString(),
    flags: [{ key: LOCKED, launchLocked: true, gateSatisfied: gate }, { key: OFF_KEY, values: { global: "OFF" } }, ...extra],
  });

/** In-memory FlagSnapshotCache, the shape the service uses. */
function fakePrisma() {
  const h: { row: { product: string; version: string; etag: string | null; body: unknown; fetchedAt: Date } | null } = { row: null };
  return Object.assign(h, {
    flagSnapshotCache: {
      findUnique: async () => h.row,
      upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => { h.row = (h.row ? { ...h.row, ...update } : { fetchedAt: new Date(), ...create }) as never; /* fetchedAt defaults to now() */ },
      update: async ({ data }: { data: Record<string, unknown> }) => { if (!h.row) throw new Error("no row"); h.row = { ...h.row, ...data } as never; },
    },
  });
}
const restore = (s: FeatureFlagsService) => ((s as unknown as { restore?: () => Promise<unknown> }).restore ?? (s as unknown as { loadPersisted: () => Promise<unknown> }).loadPersisted).call(s);

let server: Server | null = null;
let mode: "ok" | "304" | "hang" = "ok";
let served: Record<string, unknown> = snapshot(1);
const start = async (port = 0) => {
  server = createServer((req, res) => {
    if (mode === "hang") return; // never answers
    if (mode === "304" && req.headers["if-none-match"]) { res.statusCode = 304; return void res.end(); }
    res.setHeader("etag", `"v${served.version}"`); res.setHeader("content-type", "application/json"); res.end(JSON.stringify(served));
  });
  await new Promise<void>((r) => server!.listen(port, "127.0.0.1", r));
  return (server.address() as AddressInfo).port;
};
const kill = async () => { const s = server!; server = null; s.closeAllConnections(); await new Promise<void>((r) => s.close(() => r())); };
const make = (prisma?: ReturnType<typeof fakePrisma>) => new FeatureFlagsService(prisma as never);

const ENV = ["KIORLY_FLAGS_URL", "KIORLY_PRODUCT_KEY", "KIORLY_PRODUCT_SECRET", "FLAGS_POLL_ENABLED", "KIORLY_FLAGS_LKG_MAX_AGE_MS", "KIORLY_FLAGS_FETCH_TIMEOUT_MS"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => { saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]])); mode = "ok"; served = snapshot(1); process.env.KIORLY_PRODUCT_KEY = "k"; process.env.KIORLY_PRODUCT_SECRET = SECRET; process.env.FLAGS_POLL_ENABLED = "true"; });
afterEach(async () => { if (server) await kill(); for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe("LKG pure policy", () => {
  it("max age is bounded and defaults to 24 h", () => {
    assert.equal(lkgPolicy({}).maxAgeMs, 86_400_000);
    assert.equal(lkgPolicy({ KIORLY_FLAGS_LKG_MAX_AGE_MS: "3600000" }).maxAgeMs, 3_600_000);
    assert.equal(lkgPolicy({ KIORLY_FLAGS_LKG_MAX_AGE_MS: "5" }).maxAgeMs, 86_400_000, "below the floor: default");
    assert.equal(lkgPolicy({ KIORLY_FLAGS_LKG_MAX_AGE_MS: "abc" }).maxAgeMs, 86_400_000);
    assert.equal(lkgPolicy({ KIORLY_FLAGS_LKG_MAX_AGE_MS: String(10 ** 12) }).maxAgeMs, 86_400_000, "above the ceiling: default");
  });
  it("states", () => {
    const b = { hasSnapshot: true, pollingOn: true, lastConfirmedAt: 1000, lastRefreshOk: true, now: 2000, maxAgeMs: 5000 };
    assert.equal(lkgState({ ...b, hasSnapshot: false }), "none");
    assert.equal(lkgState({ ...b, pollingOn: false, now: 10 ** 9 }), "static");
    assert.equal(lkgState(b), "live");
    assert.equal(lkgState({ ...b, lastRefreshOk: false }), "stale");
    assert.equal(lkgState({ ...b, lastRefreshOk: false, now: 7000 }), "expired");
    assert.equal(lkgState({ ...b, lastConfirmedAt: null }), "expired");
  });
  it("backoff doubles and is capped", () => {
    const p = { backoffBaseMs: 5000, backoffMaxMs: 300_000 };
    assert.deepEqual([0, 1, 2, 3, 20].map((n) => lkgBackoffMs(n, p)), [0, 5000, 10_000, 20_000, 300_000]);
  });
  it("degraded view never opens anything and does not mutate its input", () => {
    const src = { flags: [{ key: "a", launchLocked: true, gateSatisfied: true }, { key: "b" }, { key: "c", expiresAt: "2026-01-02T00:00:00Z" }, { key: "d", expiresAt: "2025-01-01T00:00:00Z" }] as { key: string; launchLocked?: boolean; gateSatisfied?: boolean; expiresAt?: string }[] };
    const copy = JSON.stringify(src);
    const last = Date.parse("2026-01-01T00:00:00Z");
    const stale = degradedView(src, { state: "stale", lastConfirmedAt: last, codeLocked: () => false });
    assert.equal(stale.flags[0]!.gateSatisfied, true, "stale keeps a satisfied gate");
    assert.equal("expiresAt" in stale.flags[2]!, false, "a restriction live at last confirmation stays in force");
    assert.equal(stale.flags[3]!.expiresAt, "2025-01-01T00:00:00Z", "already expired before confirmation: unchanged");
    const exp = degradedView(src, { state: "expired", lastConfirmedAt: last, codeLocked: (k) => k === "b" });
    assert.deepEqual([exp.flags[0]!.gateSatisfied, exp.flags[1]!.launchLocked, exp.flags[1]!.gateSatisfied], [false, true, false]);
    assert.equal(JSON.stringify(src), copy);
  });
});

describe("last-known-good flag cache: control-plane-down drill", () => {
  const url = (port: number) => { process.env.KIORLY_FLAGS_URL = `http://127.0.0.1:${port}/api/v1/control/v1/flags/snapshot`; };
  const decide = (s: FeatureFlagsService) => ({ locked: s.isEnabled(LOCKED), on: s.isEnabled(ON_KEY), off: s.isEnabled(OFF_KEY) });

  it("warm cache: control plane killed, the product keeps serving the cached decisions, and refreshes when it is back", async () => {
    const db = fakePrisma();
    const port = await start(); url(port);
    const s = make(db);
    assert.equal(await s.refresh(), "updated");
    assert.deepEqual(decide(s), { locked: true, on: true, off: false });
    assert.equal(s.lkgState(), "live");

    await kill(); // control plane / marketplace down
    assert.equal(await s.refresh(), "failed");
    assert.deepEqual(decide(s), { locked: true, on: true, off: false }, "same decisions while down");
    assert.equal(s.lkgState(), "stale");
    assert.equal(s.lkgStatus().consecutiveFailures, 1);

    // product restarts while the control plane is still down: the persisted copy is restored
    const s2 = make(db);
    await restore(s2);
    assert.equal(await s2.refresh(), "failed");
    assert.deepEqual(decide(s2), { locked: true, on: true, off: false });
    assert.equal(s2.getSnapshotVersion(), 1);
    assert.equal(s2.lkgStatus().counters.restored, 1);

    // control plane returns with a newer snapshot (gate withdrawn): cache refreshes and state is live again
    served = snapshot(2, [], false);
    await start(port);
    assert.equal(await s2.refresh(), "updated");
    assert.equal(s2.lkgState(), "live");
    assert.equal(s2.isEnabled(LOCKED), false);
    assert.equal(s2.getSnapshotVersion(), 2);
    assert.equal(db.row?.version, "2");
  });

  it("cold start with no cache and the control plane down: launch-locked flags stay OFF, nothing opens", async () => {
    const port = await start(); await kill(); url(port);
    const s = make(fakePrisma());
    await restore(s);
    assert.equal(await s.refresh(), "failed");
    assert.equal(s.lkgState(), "none");
    assert.equal(s.isEnabled(LOCKED), false);
    for (const f of defs.filter((d) => d.launchLocked)) assert.equal(s.isEnabled(f.key), false, f.key);
    assert.equal(s.isEnabled(ON_KEY), true, "ordinary flags keep their code default");
  });

  it("cold start without a database either: same fail-closed answer", async () => {
    const s = make(undefined);
    await restore(s);
    assert.equal(s.isEnabled(LOCKED), false);
  });

  it("cache older than the bound: launch-locked forced OFF, an OFF never turns ON, ordinary ON flags keep serving", async () => {
    process.env.KIORLY_FLAGS_LKG_MAX_AGE_MS = "60000";
    const db = fakePrisma();
    db.row = { product: PRODUCT, version: "1", etag: '"v1"', body: snapshot(1), fetchedAt: new Date(Date.now() - 3_600_000) };
    const port = await start(); await kill(); url(port);
    const s = make(db);
    await restore(s);
    assert.equal(await s.refresh(), "failed");
    assert.equal(s.lkgState(), "expired");
    assert.deepEqual(decide(s), { locked: false, on: true, off: false });
  });

  it("cache inside the bound while polling is on and the control plane is down: still serves", async () => {
    process.env.KIORLY_FLAGS_LKG_MAX_AGE_MS = "3600000";
    const db = fakePrisma();
    db.row = { product: PRODUCT, version: "1", etag: null, body: snapshot(1), fetchedAt: new Date(Date.now() - 600_000) };
    const s = make(db); await restore(s);
    assert.equal(s.lkgState(), "stale");
    assert.equal(s.isEnabled(LOCKED), true);
  });

  it("a restriction with an expiry that lapses while the cache is stale stays in force", async () => {
    const db = fakePrisma();
    const past = new Date(Date.now() - 60_000).toISOString();
    db.row = { product: PRODUCT, version: "1", etag: null, body: snapshot(1, [{ key: TIMED_KEY, values: { global: "OFF" }, expiresAt: past }]), fetchedAt: new Date(Date.now() - 3_600_000) };
    process.env.KIORLY_FLAGS_LKG_MAX_AGE_MS = "86400000";
    const s = make(db); await restore(s);
    assert.equal(s.lkgState(), "stale");
    assert.equal(s.isEnabled(TIMED_KEY), false, "expired after last confirmation: not opened on stale data");
    const fresh = make(); fresh.setSnapshot(db.row.body as never);
    assert.equal(fresh.isEnabled(TIMED_KEY), true, "a live (confirmed) snapshot honours the expiry as before");
  });

  it("a cached row that fails its signature or names another product is discarded", async () => {
    const db = fakePrisma();
    const tampered = snapshot(1) as unknown as { flags: Record<string, unknown>[] };
    tampered.flags[0] = { key: LOCKED, launchLocked: true, gateSatisfied: true, note: "edited" };
    db.row = { product: PRODUCT, version: "1", etag: null, body: tampered, fetchedAt: new Date() };
    const s = make(db); await restore(s);
    assert.equal(s.getSnapshotVersion(), null);
    assert.equal(s.isEnabled(LOCKED), false);
    assert.equal(s.lkgStatus().counters.restoreRejected, 1);
    db.row = { product: PRODUCT, version: "1", etag: null, body: { ...snapshot(1), product: "someone-else" }, fetchedAt: new Date() };
    const s2 = make(db); await restore(s2);
    assert.equal(s2.getSnapshotVersion(), null);
  });

  it("a hung control plane is cut off by the fetch timeout and does not block", async () => {
    process.env.KIORLY_FLAGS_FETCH_TIMEOUT_MS = "300";
    mode = "hang";
    const port = await start(); url(port);
    const s = make(fakePrisma()); s.setSnapshot(snapshot(1) as never);
    const t0 = Date.now();
    assert.equal(await s.refresh(), "failed");
    assert.ok(Date.now() - t0 < 3000);
    assert.equal(s.isEnabled(LOCKED), true, "last known good keeps serving");
  });

  it("a 304 keeps the cache young and refreshes are single-flight", async () => {
    const db = fakePrisma();
    const port = await start(); url(port);
    const s = make(db);
    await s.refresh();
    db.row = { ...db.row!, fetchedAt: new Date(Date.now() - 3_600_000) };
    mode = "304";
    const [a, b] = await Promise.all([s.refresh(), s.refresh()]);
    assert.equal(a, "not-modified"); assert.equal(b, "not-modified");
    assert.ok(Date.now() - db.row!.fetchedAt.getTime() < 5000, "fetchedAt moved forward");
    assert.equal(s.lkgStatus().counters.refreshNotModified, 1, "one network call for two callers");
  });

  it("status carries versions, ages and counters only", async () => {
    const s = make(fakePrisma()); s.setSnapshot(snapshot(7) as never);
    const st = readLkgStatus().find((x) => x.product === PRODUCT)!;
    assert.deepEqual(Object.keys(st).sort(), ["ageMs", "consecutiveFailures", "counters", "maxAgeMs", "product", "state", "version"]);
    assert.equal(st.version, 7);
  });

  it("polling off: the age limit does not apply (nothing is expected to refresh the cache)", async () => {
    process.env.FLAGS_POLL_ENABLED = "false";
    const db = fakePrisma();
    db.row = { product: PRODUCT, version: "1", etag: null, body: snapshot(1), fetchedAt: new Date(Date.now() - 10 * 86_400_000) };
    const s = make(db); await restore(s);
    assert.equal(s.lkgState(), "static");
    assert.equal(s.isEnabled(LOCKED), true);
  });
});
