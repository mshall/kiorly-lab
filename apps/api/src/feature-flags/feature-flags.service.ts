import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { flagGate } from "@kiorly/engines";
import { FlagSnapshotConsumer } from "@kiorly/flag-snapshot";
import type { FlagSnapshotConsumerConfig } from "@kiorly/flag-snapshot";
import { ENTITLEMENT_KEYS, EVALUATED_FLAG_DEFINITIONS } from "./feature-flag-keys";
import type { FlagSnapshot } from "./flag-snapshot";
import { SAFETY_CONTROL_IDS } from "./safety-controls";
import type { FlagCacheState } from "./flag-stale-bound";
import { lkgState, registerLkgStatus, type LkgState, type LkgStatus } from "./flag-lkg";
import { LAB_PRODUCT, labCrypto, labFetchAllowed, labFlagConfig, labFlagEnvKey, labFlagStore, labPollingOn } from "./lab-flag-snapshot.factory";

export type FlagContext = flagGate.FlagContext;

/** E06-G1: the control plane writes market codes upper-case and the contract compares them case-insensitively; the shared gate compares exactly, so a lower-case context market would skip an OFF (fail-open). Normalised here until the shared engine does it. */
const normaliseCtx = (ctx: FlagContext): FlagContext => (ctx.market ? { ...ctx, market: ctx.market.toUpperCase() } : ctx);
export type FlagDecision = flagGate.FlagDecision;

/** Code default of the launch lock for a key the snapshot row does not carry: Lab's own definitions (not the contracts catalogue). */
const LOCKED_BY_DEFAULT = new Set(EVALUATED_FLAG_DEFINITIONS.filter((d) => d.launchLocked === true).map((d) => d.key));

/**
 * STUB evaluator over the Kiorly snapshot. Local evaluation only; missing snapshot => code defaults
 * (ON, launch-locked OFF). Effective = global AND market AND org AND dependencies (ADR-023).
 * Plan entitlement (HTTP 402) is a separate concern and not modelled here.
 *
 * The signed snapshot consumer (poll with ETag, signature, anti-rollback, last-known-good in `FlagSnapshotCache`, sticky OFF, bounded staleness, launch-locked hold, poll
 * back-off) is the shared `@kiorly/flag-snapshot` module (vendored slim pack; see lab-flag-snapshot.factory.ts for Lab's settings and store). This class is the facade that keeps
 * Lab's names (`loadPersisted`, `refresh`, `setSnapshot`, `cacheState`, `lkgState`, `lkgStatus`, `meta`, ...) and Lab's own evaluator (`@kiorly/engines` flagGate over the consumer's
 * `effectiveSnapshot()`): the marketplace or control plane being down never blocks boot or a request; the last verified snapshot keeps serving; an OFF (or a restriction whose
 * expiry lapsed while it could not be confirmed) never turns ON by itself; launch-locked flags close once the bound passes.
 * Lab reads its environment at call time: the shared config object is refreshed in place when (and only when) one of the variables it depends on changed.
 */
@Injectable()
export class FeatureFlagsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(FeatureFlagsService.name);
  private readonly cfg: FlagSnapshotConsumerConfig = labFlagConfig();
  private cfgKey = labFlagEnvKey(process.env);
  private readonly consumer: FlagSnapshotConsumer;
  private fetchImpl: typeof fetch | null = null;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<"updated" | "not-modified" | "failed"> | null = null;
  /** LKG bookkeeping for the `lkgState` vocabulary: false from a restore (or a failed refresh) until a refresh succeeds. */
  private lastRefreshOk = true;
  /** Persisted copies that carried no signature at all (counted with the shared consumer's signature rejections, as the previous copy did). */
  private unsignedRestored = 0;

  constructor(@Optional() @Inject(PrismaService) prisma?: PrismaService) {
    this.consumer = new FlagSnapshotConsumer({
      store: labFlagStore(prisma as never, (body) => this.noteStoredRow(body)),
      config: this.cfg,
      runtime: {
        // Lab always handed the fetch a URL object (and tests inspect it); the shared consumer builds a string
        fetch: ((input: string | URL | Request, init?: RequestInit) => {
          if (!labFetchAllowed()) throw new Error("KIORLY_FLAGS_URL is not configured");
          return (this.fetchImpl ?? globalThis.fetch)(typeof input === "string" ? new URL(input) : input, init);
        }) as typeof fetch,
        log: (level, message) => (level === "warn" ? this.log.warn(message) : this.log.log(message)),
        crypto: labCrypto,
      },
      isLaunchLockedDefault: (key) => LOCKED_BY_DEFAULT.has(key),
    });
    registerLkgStatus(LAB_PRODUCT, () => this.lkgStatus());
  }

  /** Re-reads Lab's variables into the shared config only when one of them changed (a no-op in production, where the environment is fixed at boot). */
  private sync(): void {
    const key = labFlagEnvKey(process.env);
    if (key === this.cfgKey) return;
    Object.assign(this.cfg, labFlagConfig());
    this.cfgKey = key;
  }

  private noteStoredRow(body: unknown): void {
    const b = body as { product?: unknown; flags?: unknown; signature?: unknown } | null;
    if (this.cfg.secret && b && typeof b === "object" && b.product === LAB_PRODUCT && Array.isArray(b.flags) && !(typeof b.signature === "string" && b.signature)) this.unsignedRestored++;
  }

  /** AH-C4 G3: bodies (fetched or persisted) rejected for a missing or invalid signature since boot. */
  get rejectedSnapshots(): number { return this.consumer.meta().rejectedSignature + this.unsignedRestored; }
  /** V20.2 s11: validly signed snapshots refused because their version was lower than the applied one (anti-rollback). */
  get rejectedRollback(): number { return this.consumer.meta().rejectedRollback; }

  /** Runs one consumer operation and keeps `lastRefreshOk` in step with what its counters say (the poll loop and manual refreshes go through here). */
  private async track<T>(op: () => Promise<T>): Promise<T> {
    const a = this.consumer.meta();
    const r = await op();
    const b = this.consumer.meta();
    if (b.refreshFailed > a.refreshFailed) this.lastRefreshOk = false;
    else if (b.refreshOk > a.refreshOk || b.refreshNotModified > a.refreshNotModified) this.lastRefreshOk = true;
    return r;
  }

  /** Poll-loop step: while the control plane keeps failing the attempts back off (5 s doubling to 5 min) so a down control plane is not hammered. Manual and webhook refreshes always try. */
  private async tick(): Promise<void> {
    this.sync();
    await this.track(() => this.consumer.tick());
  }

  private confirmedAtMs(): number | null {
    const at = this.consumer.meta().fetchedAt;
    return at ? Date.parse(at) : null;
  }

  /** The age after which the cache is EXPIRED: KIORLY_FLAGS_MAX_STALE_MS when set (0 = no bound), else KIORLY_FLAGS_LKG_MAX_AGE_MS (default 24 h) while polling is on, else no bound. */
  private maxStaleMs(): number | null {
    this.sync();
    return this.cfg.maxStaleMs;
  }

  lkgState(now = Date.now()): LkgState {
    const bound = this.maxStaleMs();
    return lkgState({ hasSnapshot: this.consumer.getSnapshot() !== null, pollingOn: labPollingOn() || bound !== null, lastConfirmedAt: this.confirmedAtMs(), lastRefreshOk: this.lastRefreshOk, now, maxAgeMs: bound ?? Number.MAX_SAFE_INTEGER });
  }

  /** Metrics and status for the internal health route: versions, ages and counters only. */
  lkgStatus(now = Date.now()): LkgStatus {
    const state = this.lkgState(now);
    const at = this.confirmedAtMs();
    const m = this.consumer.meta(now);
    const counters = { refreshOk: m.refreshOk, refreshNotModified: m.refreshNotModified, refreshFailed: m.refreshFailed, restored: m.restored, restoreRejected: m.restoreRejected, persistFailed: m.persistFailed };
    return { product: LAB_PRODUCT, state, version: this.getSnapshotVersion(), ageMs: at === null ? null : now - at, maxAgeMs: this.maxStaleMs() ?? 0, consecutiveFailures: m.consecutiveFailures, counters };
  }

  /** Restores the last good snapshot from FlagSnapshotCache so a restart never loses flag state while the control plane is down. */
  async loadPersisted(): Promise<boolean> {
    this.sync();
    const ok = await this.consumer.loadPersisted();
    if (ok) this.lastRefreshOk = false; // unconfirmed until the first refresh succeeds
    return ok;
  }

  async onModuleInit() {
    await this.loadPersisted();
    if (labPollingOn()) {
      void this.tick();
      this.timer = setInterval(() => void this.tick(), this.cfg.pollMs);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Test seam: installs a snapshot without network, storage or verification (the flag.changed webhook calls `refresh()`, which verifies). */
  setSnapshot(snapshot: FlagSnapshot | null) {
    this.consumer.setSnapshotForTests(snapshot as never);
    this.lastRefreshOk = true;
  }

  /** AH-C4 G4: COLD / FRESH / EXPIRED, or UNMANAGED when no control plane is configured. (The shared STALE is reported as FRESH: it only gates the sticky OFF.) */
  cacheState(now = Date.now()): FlagCacheState {
    this.sync();
    // no KIORLY_FLAGS_URL: this product is not managed (UNMANAGED, or FRESH once a snapshot exists), whatever the polling switch says
    if (!labFetchAllowed()) return this.consumer.getSnapshot() ? "FRESH" : "UNMANAGED";
    const s = this.consumer.cacheState(now);
    return s === "STALE" ? "FRESH" : s;
  }

  /** Read-only status for diagnostics (no flag values). */
  meta(now = Date.now()) {
    this.sync();
    const m = this.consumer.meta(now);
    return { version: this.consumer.getSnapshot()?.version ?? null, cacheState: this.cacheState(now), ageSeconds: m.ageSeconds, maxStaleSeconds: m.maxStaleSeconds, gateSatisfiedMaxStaleSeconds: m.gateSatisfiedMaxStaleSeconds, rejectedSnapshots: this.rejectedSnapshots, rejectedRollback: this.rejectedRollback };
  }

  /**
   * The snapshot as the evaluator sees it (the shared consumer's `effectiveSnapshot()`). Fresh: the stored one, untouched. While it cannot be confirmed (stale or expired): a copy in
   * which an OFF whose expiry lapsed meanwhile stays in force (an OFF never turns ON on the consumer clock) and, once EXPIRED, held launch-locked flags are closed (G4: the per-flag
   * rule, with the opt-in extension for already-satisfied, non-MFA flags).
   */
  private effectiveSnapshot(now = Date.now()): FlagSnapshot | null {
    this.sync();
    return this.consumer.effectiveSnapshot(now) as unknown as FlagSnapshot | null;
  }

  getSnapshotVersion(): string | number | null {
    return this.consumer.getSnapshot()?.version ?? null;
  }

  /** Poll once with If-None-Match, bounded by a timeout, one at a time. Failures keep the last good snapshot (last-known-good). */
  refresh(fetchImpl: typeof fetch = fetch): Promise<"updated" | "not-modified" | "failed"> {
    if (this.inFlight) return this.inFlight;
    this.sync();
    this.fetchImpl = fetchImpl;
    const run = (async () => {
      const before = this.consumer.meta().refreshNotModified;
      const ok = await this.track(() => this.consumer.refresh("manual"));
      if (!ok) { this.lastRefreshOk = false; return "failed" as const; }
      return this.consumer.meta().refreshNotModified > before ? ("not-modified" as const) : ("updated" as const);
    })().finally(() => { this.inFlight = null; this.fetchImpl = null; });
    this.inFlight = run;
    return run;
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
