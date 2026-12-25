/**
 * W241: Lab consumes the shared signed flag snapshot consumer (`@kiorly/flag-snapshot`, slim pack). What this file pins is the glue and the decisions:
 *  - the settings read Lab's own variables only; the shared module's extra switches can change nothing (sticky OFF, LOCAL_OFF, timeout, URL variable);
 *  - the persisted row keeps its columns and format (a row written by the previous code loads; a row written now has the same shape);
 *  - D-PHA-1 (no secret: persisted copy ignored), D-PHA-2 (an OFF already lapsed at the last confirmation stays OFF while unconfirmed), the EXPIRED launch-lock rule (D-RAD-3: a
 *    key the SNAPSHOT locks closes even when Lab's code default does not), MFA-gated and unsatisfied flags never held open;
 *  - polling on without a URL still ages the cache out and never makes a request; no product key: no request, persisted copy still verified.
 * Offline (stubbed Prisma and fetch), synthetic signed snapshots, no real flag read or flipped.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signSnapshot } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";
import { labFlagConfig } from "./lab-flag-snapshot.factory";

const SECRET = "synthetic-secret";
const HOUR = 3_600_000;
const URL_ = "http://localhost:4000/api/v1/control/v1/flags/snapshot?extra=1";
const LOCKED = "lab.continuity_events"; // launch-locked by Lab's code default, gate satisfied in the snapshot
const ORDINARY = "lab.home_collection"; // ordinary
const TIMEBOXED = "lab.kiorly_bookings"; // ordinary, OFF with an expiry
const MODULE = "lab.module"; // ordinary; the snapshot below marks it launch-locked although Lab's code default does not

const row = (key: string, extra: Record<string, unknown> = {}) => ({ key, class: "Module", scopes: ["global"], dependsOn: [], launchLocked: false, gateSatisfied: true, values: {}, ...extra });
const signed = (version: number, flags: object[]) => { const b = { product: "kiorly-lab", version, generatedAt: "2026-12-26T10:00:00.000Z", flags }; return { ...b, signature: signSnapshot(SECRET, b as never) }; };
const dbRow = (body: unknown, ageHours: number) => ({ product: "kiorly-lab", version: String((body as { version: number }).version), etag: '"v"', body, fetchedAt: new Date(Date.now() - ageHours * HOUR) });
const prismaWith = (r: ReturnType<typeof dbRow> | null) => {
  const h: { row: ReturnType<typeof dbRow> | null; upserts: Record<string, unknown>[] } = { row: r, upserts: [] };
  return Object.assign(h, { flagSnapshotCache: {
    findUnique: async () => h.row,
    upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => { h.upserts.push(create); h.row = (h.row ? { ...h.row, ...update } : { ...create }) as never; },
    update: async ({ data }: { data: Record<string, unknown> }) => { if (h.row) h.row = { ...h.row, ...data } as never; },
  } });
};
const restored = async (r: ReturnType<typeof dbRow>) => { const s = new FeatureFlagsService(prismaWith(r) as never); await s.loadPersisted(); return s; };

describe("W241 Lab on the shared flag snapshot consumer", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const k of Object.keys(process.env)) if (/^(KIORLY_FLAGS_|KIORLY_CONTROL_PLANE|FLAGS_POLL)/.test(k)) delete process.env[k];
    process.env.KIORLY_FLAGS_URL = URL_;
    process.env.KIORLY_PRODUCT_KEY = "k";
    process.env.KIORLY_PRODUCT_SECRET = SECRET;
  });
  afterEach(() => { process.env = { ...saved }; });

  describe("settings", () => {
    it("only KIORLY_FLAGS_URL switches the cache on (the shared module's KIORLY_CONTROL_PLANE_URL is not read); the URL is split into origin and signed path", () => {
      assert.deepEqual([labFlagConfig().controlPlaneUrl, labFlagConfig().snapshotPath], ["http://localhost:4000", "/api/v1/control/v1/flags/snapshot"]);
      delete process.env.KIORLY_FLAGS_URL;
      process.env.KIORLY_CONTROL_PLANE_URL = "http://cp.example";
      process.env.KIORLY_FLAGS_PRODUCT_KEY = "other"; process.env.KIORLY_FLAGS_SECRET = "other";
      assert.equal(labFlagConfig().controlPlaneUrl, null);
      assert.equal(labFlagConfig().productKey, "k", "the product key is Lab's KIORLY_PRODUCT_KEY");
      assert.equal(new FeatureFlagsService().cacheState(), "UNMANAGED");
    });

    it("the shared module's extra switches change nothing: sticky OFF, break-glass list, timeout, hard validity and shape level are pinned", () => {
      process.env.KIORLY_FLAGS_HOLD_EXPIRED_OFF = "0";
      process.env.KIORLY_FLAGS_LOCAL_OFF = "lab.module,lab.home_collection";
      process.env.KIORLY_FLAGS_TIMEOUT_MS = "1";
      process.env.KIORLY_FLAGS_HARD_VALIDITY_MS = "1000";
      process.env.KIORLY_FLAGS_POLL_MS = "1000";
      process.env.KIORLY_FLAGS_STALE_ALERT_MS = "1";
      const c = labFlagConfig();
      assert.equal(c.expiredOffHold, "outage");
      assert.equal(c.localOff.size, 0);
      assert.equal(c.timeoutMs, 5000);
      assert.equal(c.hardValidityMs, null);
      assert.equal(c.pollMs, 30_000);
      assert.equal(c.strictShape, false);
      assert.equal(c.backoff, "exponential");
      assert.equal(new FeatureFlagsService().isEnabled("lab.module"), true, "LOCAL_OFF does not close anything");
    });

    it("Lab's own names and clamps still apply (D-PHA-3)", () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      process.env.FLAGS_POLL_INTERVAL_MS = "5000";
      process.env.KIORLY_FLAGS_FETCH_TIMEOUT_MS = "300";
      process.env.KIORLY_FLAGS_LKG_MAX_AGE_MS = "3600000";
      process.env.KIORLY_FLAGS_ACCEPT_VERSION_RESET = "kiorly-lab";
      const c = labFlagConfig();
      assert.deepEqual([c.pollMs, c.timeoutMs, c.maxStaleMs, c.acceptVersionReset], [5000, 300, HOUR, true]);
      process.env.FLAGS_POLL_INTERVAL_MS = "nope";
      assert.equal(labFlagConfig().pollMs, 30_000, "an invalid interval falls back instead of becoming a 1 ms timer");
      process.env.KIORLY_FLAGS_MAX_STALE_MS = "garbage";
      assert.equal(labFlagConfig().maxStaleMs, null, "an invalid explicit bound means no bound (Lab's rule), not the shared 24 h default");
    });

    it("the environment is read at call time: a change after boot reaches the shared consumer", async () => {
      delete process.env.KIORLY_FLAGS_URL;
      const s = new FeatureFlagsService(prismaWith(null) as never);
      assert.equal(s.cacheState(), "UNMANAGED");
      process.env.KIORLY_FLAGS_URL = URL_;
      assert.equal(s.cacheState(), "COLD");
      const seen: string[] = [];
      assert.equal(await s.refresh((async (u: URL) => { seen.push(`${u.origin}${u.pathname}?${u.searchParams.get("product")}`); return new Response(JSON.stringify(signed(1, [])), { status: 200 }); }) as unknown as typeof fetch), "updated");
      assert.deepEqual(seen, ["http://localhost:4000/api/v1/control/v1/flags/snapshot?kiorly-lab"]);
    });
  });

  describe("persisted row (table FlagSnapshotCache, unchanged)", () => {
    it("a row written by the previous code loads (product, version text, etag, body, fetchedAt)", async () => {
      const s = await restored(dbRow(signed(5, [row(ORDINARY, { values: { global: "OFF" } })]), 0.5));
      assert.equal(s.getSnapshotVersion(), 5);
      assert.equal(s.isEnabled(ORDINARY), false);
      assert.equal(s.lkgStatus().counters.restored, 1);
    });

    it("what is written now has the same columns and the signed body unchanged, so a rollback of this change reads it", async () => {
      const db = prismaWith(null);
      const s = new FeatureFlagsService(db as never);
      const body = signed(7, [row(ORDINARY, { values: { global: "OFF" } })]);
      assert.equal(await s.refresh((async () => new Response(JSON.stringify(body), { status: 200, headers: { etag: '"v7"' } })) as typeof fetch), "updated");
      const w = db.upserts[0]!;
      assert.deepEqual(Object.keys(w).sort(), ["body", "etag", "fetchedAt", "product", "version"]);
      assert.deepEqual([w.product, w.version, w.etag], ["kiorly-lab", "7", '"v7"']);
      assert.deepEqual(w.body, body);
      assert.ok(w.fetchedAt instanceof Date);
    });

    it("a row without fetchedAt (impossible: the column is NOT NULL) gets the oldest age anchor: it can only close, never extend", async () => {
      process.env.KIORLY_FLAGS_MAX_STALE_MS = String(24 * HOUR);
      const r = { ...dbRow(signed(2, [row(LOCKED, { launchLocked: true })]), 0), fetchedAt: undefined };
      const s = await restored(r as never);
      assert.equal(s.cacheState(), "EXPIRED");
      assert.equal(s.isEnabled(LOCKED), false);
    });
  });

  describe("decisions", () => {
    it("D-PHA-2: with the cache unconfirmed, an OFF whose expiry was already past at the last confirmation stays OFF (the previous code lifted it); confirmed, the expiry is honoured as before", async () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      const lapsed = new Date(Date.now() - 5 * HOUR).toISOString(); // lapsed BEFORE the last confirmation 3 h ago
      const body = signed(3, [row(TIMEBOXED, { values: { global: "OFF" }, expiresAt: lapsed })]);
      const s = await restored(dbRow(body, 3));
      assert.equal(s.isEnabled(TIMEBOXED), false);
      const confirmed = new FeatureFlagsService();
      confirmed.setSnapshot(body as never);
      assert.equal(confirmed.isEnabled(TIMEBOXED), true, "a confirmed snapshot honours the expiry");
    });

    it("the shared module's HOLD_EXPIRED_OFF switch cannot lift a held OFF", async () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      process.env.KIORLY_FLAGS_HOLD_EXPIRED_OFF = "0";
      const body = signed(3, [row(TIMEBOXED, { values: { global: "OFF" }, expiresAt: new Date(Date.now() - HOUR).toISOString() })]);
      assert.equal((await restored(dbRow(body, 3))).isEnabled(TIMEBOXED), false);
    });

    it("EXPIRED closes a key the SNAPSHOT marks launch-locked even though Lab's code default does not (D-RAD-3); within the bound it follows its gate bit", async () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      const body = signed(4, [row(MODULE, { launchLocked: true, gateSatisfied: true })]);
      assert.equal((await restored(dbRow(body, 2))).isEnabled(MODULE), true);
      assert.equal((await restored(dbRow(body, 30))).isEnabled(MODULE), false);
    });

    it("an already-satisfied flag is held open past the base bound only with the opt-in extension; an unsatisfied one and an MFA-gated one never are", async () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS = String(72 * HOUR);
      const MFA = "clinic.passport_portal_v1"; // catalogue gate mentions MFA step-up
      const body = signed(6, [row(LOCKED, { launchLocked: true }), row("lab.identity_events", { launchLocked: true, gateSatisfied: false }), row(MFA, { launchLocked: true })]);
      const s = await restored(dbRow(body, 30));
      const view = (s as unknown as { effectiveSnapshot(): { flags: { key: string; gateSatisfied?: boolean }[] } }).effectiveSnapshot();
      const gate = (k: string) => view.flags.find((f) => f.key === k)?.gateSatisfied;
      assert.equal(gate(LOCKED), true, "satisfied, non-MFA, inside the extension");
      assert.equal(gate("lab.identity_events"), false);
      assert.equal(gate(MFA), false, "MFA-gated: human-only, closed at the base bound");
    });

    it("an unsigned persisted copy counts as a rejected snapshot; a foreign product does not", async () => {
      const unsigned = { product: "kiorly-lab", version: 2, generatedAt: "2026-12-26T10:00:00.000Z", flags: [] };
      const s = await restored(dbRow(unsigned, 1));
      assert.deepEqual([s.getSnapshotVersion(), s.rejectedSnapshots], [null, 1]);
      const f = await restored(dbRow({ ...unsigned, product: "someone-else" }, 1));
      assert.equal(f.rejectedSnapshots, 0);
    });
  });

  describe("polling edge cases", () => {
    it("polling on without a URL: the cache still ages out (EXPIRED closes launch-locked) and no request is ever made", async () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      delete process.env.KIORLY_FLAGS_URL;
      const s = await restored(dbRow(signed(8, [row(LOCKED, { launchLocked: true })]), 30));
      assert.equal(s.lkgState(), "expired");
      assert.equal(s.isEnabled(LOCKED), false);
      assert.equal(s.cacheState(), "FRESH", "not managed: the status keeps reporting what it always did");
      let calls = 0;
      assert.equal(await s.refresh((async () => { calls++; return new Response("{}"); }) as typeof fetch), "failed");
      assert.equal(calls, 0);
    });

    it("no product key: the poll fails before any request, a persisted copy is still verified and restored", async () => {
      delete process.env.KIORLY_PRODUCT_KEY;
      const s = await restored(dbRow(signed(9, []), 0.1));
      assert.equal(s.getSnapshotVersion(), 9);
      let calls = 0;
      assert.equal(await s.refresh((async () => { calls++; return new Response("{}"); }) as typeof fetch), "failed");
      assert.equal(calls, 0);
      assert.equal(s.lkgStatus().consecutiveFailures, 1);
    });

    it("a signed body that is not a snapshot of this product or has malformed rows is refused and the last good copy is kept", async () => {
      const s = new FeatureFlagsService();
      assert.equal(await s.refresh((async () => new Response(JSON.stringify(signed(1, [row(ORDINARY)])), { status: 200 })) as typeof fetch), "updated");
      const foreign = { ...signed(2, []), product: "kiorly-pharmacy" };
      assert.equal(await s.refresh((async () => new Response(JSON.stringify(foreign), { status: 200 })) as typeof fetch), "failed");
      assert.equal(await s.refresh((async () => new Response(JSON.stringify(signed(3, [{ key: ORDINARY }])), { status: 200 })) as typeof fetch), "failed");
      assert.equal(s.getSnapshotVersion(), 1);
    });

    it("the poll back-off skips attempts after a failure (manual and webhook refreshes still try)", async () => {
      process.env.FLAGS_POLL_ENABLED = "true";
      const s = new FeatureFlagsService();
      let calls = 0;
      const down = (async () => { calls++; throw new Error("down"); }) as typeof fetch;
      assert.equal(await s.refresh(down), "failed");
      await (s as unknown as { tick(): Promise<void> }).tick(); // inside the back-off window: no request
      assert.equal(calls, 1);
      assert.equal(await s.refresh(down), "failed");
      assert.equal(calls, 2);
    });
  });
});
