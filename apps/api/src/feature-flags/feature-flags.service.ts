import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { flagGate } from "@kiorly/engines";
import { ENTITLEMENT_KEYS, EVALUATED_FLAG_DEFINITIONS, FLAG_DEFINITIONS } from "./feature-flag-keys";
import { signControlPlaneRequest, verifySnapshot } from "@kiorly/contracts";
import type { FlagSnapshot } from "./flag-snapshot";
import { SAFETY_CONTROL_IDS } from "./safety-controls";
import { applyLaunchLockedHold, cacheStateOf, holdsFlagOff, isMfaGatedKey, parseGateSatisfiedMaxStaleMs, resolveMaxStaleMs, type FlagCacheState } from "./flag-stale-bound";
import { degradedView, lkgBackoffMs, lkgPolicy, lkgState, registerLkgStatus, type LkgState, type LkgStatus } from "./flag-lkg";

export type FlagContext = flagGate.FlagContext;

/** E06-G1: the control plane writes market codes upper-case and the contract compares them case-insensitively; the shared gate compares exactly, so a lower-case context market would skip an OFF (fail-open). Normalised here until the shared engine does it. */
const normaliseCtx = (ctx: FlagContext): FlagContext => (ctx.market ? { ...ctx, market: ctx.market.toUpperCase() } : ctx);
export type FlagDecision = flagGate.FlagDecision;

/**
 * STUB evaluator over the Kiorly snapshot. Local evaluation only; missing snapshot => code defaults
 * (ON, launch-locked OFF). Effective = global AND market AND org AND dependencies (ADR-023).
 * Plan entitlement (HTTP 402) is a separate concern and not modelled here.
 *
 * Last-known-good (service separation stage 1, flag-lkg.ts) on top of the AH-C4 G3 signature rule and the G4 stale bound (flag-stale-bound.ts):
 * the marketplace or control plane being down never blocks boot or a request; the last verified snapshot keeps serving; an OFF (or a restriction
 * whose expiry lapsed while it could not be confirmed) never turns ON by itself; launch-locked flags close once the bound passes.
 */
@Injectable()
export class FeatureFlagsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(FeatureFlagsService.name);
  private snapshot: FlagSnapshot | null = null;
  private etag: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** AH-C4 G3: bodies (fetched or persisted) rejected for a missing or invalid signature since boot. */
  rejectedSnapshots = 0;
  /** V20.2 s11: validly signed snapshots refused because their version was lower than the applied one (anti-rollback). */
  rejectedRollback = 0;
  /** AH-C4 G4: when the current snapshot was last confirmed by the origin (fetch, 304, push, or the persisted row). Null = never. */
  private fetchedAt: Date | null = null;
  /** LKG bookkeeping (flag-lkg.ts): how the last refresh went and the poll back-off. */
  private lastRefreshOk = true;
  private failures = 0;
  private nextAttemptAt = 0;
  private inFlight: Promise<"updated" | "not-modified" | "failed"> | null = null;
  private lastState: LkgState = "none";
  private view: { src: FlagSnapshot; key: string; value: FlagSnapshot } | null = null;
  private readonly counters: LkgStatus["counters"] = { refreshOk: 0, refreshNotModified: 0, refreshFailed: 0, restored: 0, restoreRejected: 0, persistFailed: 0 };

  constructor(@Optional() @Inject(PrismaService) private readonly prisma?: PrismaService) {
    registerLkgStatus("kiorly-lab", () => this.lkgStatus());
  }

  /** Poll-loop step: while the control plane keeps failing the attempts back off (5 s doubling to 5 min) so a down control plane is not hammered. Manual and webhook refreshes always try. */
  private async tick(): Promise<void> {
    if (Date.now() < this.nextAttemptAt) return;
    await this.refresh();
  }

  private pollingOn(): boolean { return process.env.FLAGS_POLL_ENABLED === "true"; }

  /** The age after which the cache is EXPIRED: KIORLY_FLAGS_MAX_STALE_MS when set (0 = no bound), else KIORLY_FLAGS_LKG_MAX_AGE_MS (default 24 h) while polling is on, else no bound. */
  private maxStaleMs(): number | null {
    const managed = !!process.env.KIORLY_FLAGS_URL;
    return resolveMaxStaleMs(process.env.KIORLY_FLAGS_MAX_STALE_MS, this.pollingOn() ? lkgPolicy().maxAgeMs : null, managed || this.pollingOn());
  }

  private confirmedAtMs(): number | null { return this.fetchedAt ? this.fetchedAt.getTime() : null; }

  lkgState(now = Date.now()): LkgState {
    const bound = this.maxStaleMs();
    return lkgState({ hasSnapshot: this.snapshot !== null, pollingOn: this.pollingOn() || bound !== null, lastConfirmedAt: this.confirmedAtMs(), lastRefreshOk: this.lastRefreshOk, now, maxAgeMs: bound ?? Number.MAX_SAFE_INTEGER });
  }

  /** Metrics and status for the internal health route: versions, ages and counters only. */
  lkgStatus(now = Date.now()): LkgStatus {
    const state = this.lkgState(now);
    const at = this.confirmedAtMs();
    return { product: "kiorly-lab", state, version: this.getSnapshotVersion(), ageMs: at === null ? null : now - at, maxAgeMs: this.maxStaleMs() ?? 0, consecutiveFailures: this.failures, counters: { ...this.counters } };
  }

  private noteState(): void {
    const s = this.lkgState();
    if (s !== this.lastState) { this.log.warn(`flag snapshot state ${this.lastState} -> ${s} (version ${this.getSnapshotVersion() ?? "none"}, failures ${this.failures})`); this.lastState = s; }
  }

  /** Restores the last good snapshot from FlagSnapshotCache so a restart never loses flag state while the control plane is down. */
  async loadPersisted(): Promise<boolean> {
    if (!this.prisma) return false;
    try {
      const row = await this.prisma.flagSnapshotCache.findUnique({ where: { product: "kiorly-lab" } });
      if (!row) return false;
      const body = row.body as unknown as FlagSnapshot;
      // a cached row must be what the control plane signed for THIS product; anything else is discarded (code defaults, launch-locked OFF)
      const foreign = !body || typeof body !== "object" || !Array.isArray(body.flags) || (body.product && body.product !== "kiorly-lab");
      if (foreign) { this.counters.restoreRejected++; this.log.warn("cached flag snapshot rejected (shape or product); using code defaults"); return false; }
      // AH-C4 G3: a persisted copy is trusted only when its signature verifies against the product secret; otherwise it is ignored
      // (cold start on code defaults, launch-locked OFF). Without a configured secret the copy cannot be checked and is kept.
      const secret = process.env.KIORLY_PRODUCT_SECRET;
      if (secret && !verifySnapshot(secret, body as never)) {
        this.rejectedSnapshots++;
        this.counters.restoreRejected++;
        this.log.warn("persisted flag snapshot failed signature verification: ignored (starting cold)");
        return false;
      }
      this.snapshot = body;
      this.etag = row.etag;
      this.fetchedAt = row.fetchedAt ?? null;
      this.lastRefreshOk = false; // unconfirmed until the first refresh succeeds
      this.counters.restored++;
      this.log.log(`flag snapshot restored from cache (version ${row.version})`);
      return true;
    } catch {
      return false;
    }
  }

  private async persist(): Promise<void> {
    if (!this.prisma || !this.snapshot) return;
    try {
      const body = this.snapshot as unknown as Prisma.InputJsonValue;
      await this.prisma.flagSnapshotCache.upsert({
        where: { product: "kiorly-lab" },
        create: { product: "kiorly-lab", version: String(this.snapshot.version), etag: this.etag, body },
        update: { version: String(this.snapshot.version), etag: this.etag, body, fetchedAt: new Date() },
      });
    } catch (e) {
      this.counters.persistFailed++;
      this.log.warn(`could not persist flag snapshot: ${(e as Error).message}`);
    }
  }

  /** A 304 confirms the cache is still current: move its timestamp so a quiet control plane never ages the cache out (survives a restart too). */
  private async touch(): Promise<void> {
    if (!this.prisma) return;
    try {
      await this.prisma.flagSnapshotCache.update({ where: { product: "kiorly-lab" }, data: { fetchedAt: new Date() } });
    } catch (e) {
      this.counters.persistFailed++; // the origin did confirm the cache: a DB write problem never turns that into a failed refresh
      this.log.warn(`touch snapshot failed: ${(e as Error).message}`);
    }
  }

  async onModuleInit() {
    await this.loadPersisted();
    if (this.pollingOn()) {
      void this.tick();
      this.timer = setInterval(() => void this.tick(), Number(process.env.FLAGS_POLL_INTERVAL_MS ?? 30_000));
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Test seam and push handler (flag.changed webhook) entry point. */
  setSnapshot(snapshot: FlagSnapshot | null) {
    this.snapshot = snapshot;
    this.fetchedAt = snapshot ? new Date() : null;
    this.lastRefreshOk = true;
  }

  /** AH-C4 G4: COLD / FRESH / EXPIRED, or UNMANAGED when no control plane is configured. */
  cacheState(now = Date.now()): FlagCacheState {
    return cacheStateOf({ managed: !!process.env.KIORLY_FLAGS_URL, hasSnapshot: this.snapshot != null, ageMs: this.ageMs(now), maxStaleMs: this.maxStaleMs() });
  }

  private ageMs(now: number): number | null { return this.fetchedAt ? now - this.fetchedAt.getTime() : null; }

  /** Read-only status for diagnostics (no flag values). */
  meta(now = Date.now()) {
    const base = this.maxStaleMs();
    const ext = parseGateSatisfiedMaxStaleMs(process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS, base);
    const age = this.ageMs(now);
    return { version: this.snapshot?.version ?? null, cacheState: this.cacheState(now), ageSeconds: age == null ? null : Math.floor(age / 1000), maxStaleSeconds: base == null ? null : Math.floor(base / 1000), gateSatisfiedMaxStaleSeconds: ext == null ? null : Math.floor(ext / 1000), rejectedSnapshots: this.rejectedSnapshots, rejectedRollback: this.rejectedRollback };
  }

  /**
   * The snapshot as the evaluator sees it. Fresh: the stored one, untouched. While it cannot be confirmed (stale or expired): a copy in which a
   * restriction whose expiry lapsed meanwhile stays in force (an OFF never turns ON on the consumer clock) and, once EXPIRED, held launch-locked
   * flags are closed (G4: the per-flag rule, with the opt-in extension for already-satisfied, non-MFA flags).
   */
  private effectiveSnapshot(now = Date.now()): FlagSnapshot | null {
    if (!this.snapshot) return null;
    const state = this.lkgState(now);
    if (state !== "stale" && state !== "expired") return this.snapshot;
    const base = this.maxStaleMs();
    const extMs = parseGateSatisfiedMaxStaleMs(process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS, base);
    const key = `${state}:${this.fetchedAt?.getTime() ?? "-"}:${extMs ?? "-"}:${state === "expired" ? Math.floor(now / 60_000) : "-"}`;
    if (this.view && this.view.src === this.snapshot && this.view.key === key) return this.view.value;
    const isLockedDefault = (k: string) => EVALUATED_FLAG_DEFINITIONS.find((d) => d.key === k)?.launchLocked === true;
    const ageMs = this.ageMs(now);
    const value = degradedView(this.snapshot as never, {
      state,
      lastConfirmedAt: this.confirmedAtMs(),
      codeLocked: isLockedDefault,
      hold: (f) => holdsFlagOff({ state: "EXPIRED", ageMs, extMs, mfaGated: isMfaGatedKey(f.key), gateSatisfied: f.gateSatisfied === true }),
    }) as unknown as FlagSnapshot;
    this.view = { src: this.snapshot, key, value };
    return value;
  }

  getSnapshotVersion(): string | number | null {
    return this.snapshot?.version ?? null;
  }

  /** Poll once with If-None-Match, bounded by a timeout, one at a time. Failures keep the last good snapshot (last-known-good, flag-lkg.ts). */
  refresh(fetchImpl: typeof fetch = fetch): Promise<"updated" | "not-modified" | "failed"> {
    if (this.inFlight) return this.inFlight;
    const run = this.refreshOnce(fetchImpl).then((r) => {
      if (r === "failed") { this.failures++; this.lastRefreshOk = false; this.counters.refreshFailed++; this.nextAttemptAt = Date.now() + lkgBackoffMs(this.failures, lkgPolicy()); }
      else { this.failures = 0; this.lastRefreshOk = true; this.nextAttemptAt = 0; if (r === "updated") this.counters.refreshOk++; else this.counters.refreshNotModified++; }
      this.noteState();
      return r;
    }).finally(() => { this.inFlight = null; });
    this.inFlight = run;
    return run;
  }

  private async refreshOnce(fetchImpl: typeof fetch): Promise<"updated" | "not-modified" | "failed"> {
    const base = process.env.KIORLY_FLAGS_URL;
    const key = process.env.KIORLY_PRODUCT_KEY;
    const secret = process.env.KIORLY_PRODUCT_SECRET;
    if (!base || !key || !secret) return "failed";
    try {
      const url = new URL(base);
      url.searchParams.set("product", "kiorly-lab");
      // Contract scheme (kiorly-contracts signControlPlaneRequest): timestamp in epoch MILLISECONDS, signed path WITHOUT the query string.
      const headers: Record<string, string> = { ...signControlPlaneRequest({ productKey: key, productSecret: secret, method: "GET", path: url.pathname }).headers };
      if (this.etag) headers["if-none-match"] = this.etag;
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(lkgPolicy().fetchTimeoutMs) });
      if (res.status === 304) { this.fetchedAt = new Date(); await this.touch(); return "not-modified"; }
      if (!res.ok) throw new Error(`snapshot HTTP ${res.status}`);
      const body = (await res.json()) as FlagSnapshot;
      // AH-C4 G3: an unsigned body is rejected like a badly signed one (the last good snapshot is kept).
      if (!verifySnapshot(secret, body as never)) {
        this.rejectedSnapshots++;
        throw new Error(body.signature ? "snapshot signature invalid" : "snapshot unsigned");
      }
      // V20.2 s11 anti-rollback (same rule as Clinic, Radiology, Dental and provider-services): a validly signed snapshot with a LOWER version than the applied one is
      // refused, so an older copy can never lift a restriction; equal is idempotent. A deliberate reset of the origin's version counter needs the operator override
      // KIORLY_FLAGS_ACCEPT_VERSION_RESET=kiorly-lab (logged).
      const incoming = Number(body.version);
      const applied = this.snapshot ? Number(this.snapshot.version) : null;
      if (applied !== null && Number.isFinite(applied) && (!Number.isFinite(incoming) || incoming < applied)) {
        if (process.env.KIORLY_FLAGS_ACCEPT_VERSION_RESET !== "kiorly-lab" || !Number.isFinite(incoming)) {
          this.rejectedRollback++;
          throw new Error(`snapshot version ${String(body.version)} is lower than the applied ${applied}: refused (anti-rollback)`);
        }
        this.log.warn(`flag snapshot version reset accepted by operator override (from ${applied} to ${incoming})`);
      }
      this.snapshot = body;
      this.etag = res.headers.get("etag");
      this.fetchedAt = new Date();
      await this.persist();
      return "updated";
    } catch (err) {
      this.log.warn(`flag snapshot refresh failed (keeping last good): ${(err as Error).message}`);
      return "failed";
    }
  }

  /** The decision (dependency first, launch lock, expiry, then global, market, org) is @kiorly/engines flagGate.evaluate; Lab supplies the snapshot, the definitions and the safety-control ids. */
  evaluate(requestedKey: string, ctx: FlagContext = {}): FlagDecision {
    const key = requestedKey;
    return flagGate.evaluate(this.effectiveSnapshot(), EVALUATED_FLAG_DEFINITIONS, key, normaliseCtx(ctx), { safetyKeys: SAFETY_CONTROL_IDS });
  }

  /** Entitlement keys outside the shared catalogue (see ENTITLEMENT_KEYS): same snapshot layers, default ON; the plan default is applied by the caller. Never a safety control (ADR-025). */
  evaluateEntitlement(key: (typeof ENTITLEMENT_KEYS)[number], ctx: FlagContext = {}): FlagDecision {
    return flagGate.evaluateEntitlement(this.effectiveSnapshot(), ENTITLEMENT_KEYS, key, normaliseCtx(ctx), { safetyKeys: SAFETY_CONTROL_IDS });
  }

  isEnabled(key: string, ctx: FlagContext = {}): boolean {
    return this.evaluate(key, ctx).enabled;
  }
}
