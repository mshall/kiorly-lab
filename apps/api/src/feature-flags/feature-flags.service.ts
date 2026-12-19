import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { flagGate } from "@kiorly/engines";
import { ENTITLEMENT_KEYS, EVALUATED_FLAG_DEFINITIONS, FLAG_DEFINITIONS, resolveFlagKey } from "./feature-flag-keys";
import { signControlPlaneRequest, verifySnapshot } from "@kiorly/contracts";
import type { FlagSnapshot } from "./flag-snapshot";
import { SAFETY_CONTROL_IDS } from "./safety-controls";
import { kiorlyEnv } from "../common/env-compat";
import { degradedView, lkgBackoffMs, lkgPolicy, lkgState, registerLkgStatus, type LkgState, type LkgStatus } from "./flag-lkg";

export type FlagContext = flagGate.FlagContext;

/** E06-G1: the control plane writes market codes upper-case and the contract compares them case-insensitively; the shared gate compares exactly, so a lower-case context market would skip an OFF (fail-open). Normalised here until the shared engine does it. */
const normaliseCtx = (ctx: FlagContext): FlagContext => (ctx.market ? { ...ctx, market: ctx.market.toUpperCase() } : ctx);
export type FlagDecision = flagGate.FlagDecision;

/**
 * STUB evaluator over the Kiorly snapshot. Local evaluation only; missing snapshot => code defaults
 * (ON, launch-locked OFF). Effective = global AND market AND org AND dependencies (ADR-023).
 * Plan entitlement (HTTP 402) is a separate concern and not modelled here.
 */
@Injectable()
export class FeatureFlagsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(FeatureFlagsService.name);
  private snapshot: FlagSnapshot | null = null;
  private etag: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** LKG bookkeeping (flag-lkg.ts): when the snapshot was last confirmed by the control plane, and how the last refresh went. */
  private lastConfirmedAt: number | null = null;
  private lastRefreshOk = true;
  private failures = 0;
  private nextAttemptAt = 0;
  private inFlight: Promise<"updated" | "not-modified" | "failed"> | null = null;
  private lastState: LkgState = "none";
  private view: { src: FlagSnapshot; state: string; value: FlagSnapshot } | null = null;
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

  lkgState(now = Date.now()): LkgState {
    return lkgState({ hasSnapshot: this.snapshot !== null, pollingOn: this.pollingOn(), lastConfirmedAt: this.lastConfirmedAt, lastRefreshOk: this.lastRefreshOk, now, maxAgeMs: lkgPolicy().maxAgeMs });
  }

  /** Metrics and status for the internal health route: versions, ages and counters only. */
  lkgStatus(now = Date.now()): LkgStatus {
    const state = this.lkgState(now);
    return { product: "kiorly-lab", state, version: this.getSnapshotVersion(), ageMs: this.lastConfirmedAt === null ? null : now - this.lastConfirmedAt, maxAgeMs: lkgPolicy().maxAgeMs, consecutiveFailures: this.failures, counters: { ...this.counters } };
  }

  private noteState(): void {
    const s = this.lkgState();
    if (s !== this.lastState) { this.log.warn(`flag snapshot state ${this.lastState} -> ${s} (version ${this.getSnapshotVersion() ?? "none"}, failures ${this.failures})`); this.lastState = s; }
  }

  /** The snapshot the evaluator uses: the live one, or the degraded view of the cache while it cannot be confirmed. */
  private effective(): FlagSnapshot | null {
    if (!this.snapshot) return null;
    const state = this.lkgState();
    if (state !== "stale" && state !== "expired") return this.snapshot;
    if (this.view && this.view.src === this.snapshot && this.view.state === `${state}:${this.lastConfirmedAt}`) return this.view.value;
    const value = degradedView(this.snapshot as never, { state, lastConfirmedAt: this.lastConfirmedAt, codeLocked: (k) => FLAG_DEFINITIONS.some((d) => d.key === k && d.launchLocked) }) as unknown as FlagSnapshot;
    this.view = { src: this.snapshot, state: `${state}:${this.lastConfirmedAt}`, value };
    return value;
  }

  /** Restores the last good snapshot from FlagSnapshotCache so a restart never loses flag state while the control plane is down. */
  async loadPersisted(): Promise<boolean> {
    if (!this.prisma) return false;
    try {
      const row = await this.prisma.flagSnapshotCache.findUnique({ where: { product: "kiorly-lab" } });
      if (!row) return false;
      const body = row.body as unknown as FlagSnapshot;
      const secret = kiorlyEnv(process.env, "PRODUCT_SECRET");
      // a cached row must be what the control plane signed for THIS product; anything else is discarded (code defaults, launch-locked OFF)
      const foreign = !body || typeof body !== "object" || !Array.isArray(body.flags) || (body.product && body.product !== "kiorly-lab");
      const tampered = !foreign && !!body.signature && !!secret && !verifySnapshot(secret, body as never);
      if (foreign || tampered) { this.counters.restoreRejected++; this.log.warn(`cached flag snapshot rejected (${foreign ? "shape or product" : "signature"}); using code defaults`); return false; }
      this.snapshot = body;
      this.etag = row.etag;
      this.lastConfirmedAt = row.fetchedAt.getTime();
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

  /** A 304 confirms the cache is still current: move its timestamp so a quiet control plane never ages the cache out. */
  private async touch(): Promise<void> {
    if (!this.prisma) return;
    await this.prisma.flagSnapshotCache.update({ where: { product: "kiorly-lab" }, data: { fetchedAt: new Date() } }).catch((e) => { this.counters.persistFailed++; this.log.warn(`touch snapshot failed: ${(e as Error).message}`); });
  }

  async onModuleInit() {
    await this.loadPersisted();
    if (process.env.FLAGS_POLL_ENABLED === "true") {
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
    this.lastConfirmedAt = snapshot ? Date.now() : null;
    this.lastRefreshOk = true;
  }

  getSnapshotVersion(): string | number | null {
    return this.snapshot?.version ?? null;
  }

  /** Poll once with If-None-Match, bounded by a timeout, one at a time. Failures keep the last good snapshot (last-known-good, flag-lkg.ts). */
  refresh(fetchImpl: typeof fetch = fetch): Promise<"updated" | "not-modified" | "failed"> {
    if (this.inFlight) return this.inFlight;
    const run = this.refreshOnce(fetchImpl).then((r) => {
      if (r === "failed") { this.failures++; this.lastRefreshOk = false; this.counters.refreshFailed++; this.nextAttemptAt = Date.now() + lkgBackoffMs(this.failures, lkgPolicy()); }
      else { this.failures = 0; this.lastRefreshOk = true; this.nextAttemptAt = 0; this.lastConfirmedAt = Date.now(); if (r === "updated") this.counters.refreshOk++; else this.counters.refreshNotModified++; }
      this.noteState();
      return r;
    }).finally(() => { this.inFlight = null; });
    this.inFlight = run;
    return run;
  }

  private async refreshOnce(fetchImpl: typeof fetch): Promise<"updated" | "not-modified" | "failed"> {
    const base = kiorlyEnv(process.env, "FLAGS_URL");
    const key = kiorlyEnv(process.env, "PRODUCT_KEY");
    const secret = kiorlyEnv(process.env, "PRODUCT_SECRET");
    if (!base || !key || !secret) return "failed";
    try {
      const url = new URL(base);
      url.searchParams.set("product", "kiorly-lab");
      // Contract scheme (kiorex-contracts signControlPlaneRequest): timestamp in epoch MILLISECONDS, signed path WITHOUT the query string.
      const headers: Record<string, string> = { ...signControlPlaneRequest({ productKey: key, productSecret: secret, method: "GET", path: url.pathname }).headers };
      if (this.etag) headers["if-none-match"] = this.etag;
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(lkgPolicy().fetchTimeoutMs) });
      if (res.status === 304) { await this.touch(); return "not-modified"; }
      if (!res.ok) throw new Error(`snapshot HTTP ${res.status}`);
      const body = (await res.json()) as FlagSnapshot;
      if (body.signature && !verifySnapshot(secret, body as never)) throw new Error("snapshot signature invalid");
      this.snapshot = body;
      this.etag = res.headers.get("etag");
      await this.persist();
      return "updated";
    } catch (err) {
      this.log.warn(`flag snapshot refresh failed (keeping last good): ${(err as Error).message}`);
      return "failed";
    }
  }

  /** The decision (dependency first, launch lock, expiry, then global, market, org) is @kiorly/engines flagGate.evaluate; Lab supplies the snapshot, the definitions and the safety-control ids. */
  evaluate(requestedKey: string, ctx: FlagContext = {}): FlagDecision {
    const key = resolveFlagKey(requestedKey);
    return flagGate.evaluate(this.effective(), EVALUATED_FLAG_DEFINITIONS, key, normaliseCtx(ctx), { safetyKeys: SAFETY_CONTROL_IDS });
  }

  /** Entitlement keys outside the shared catalogue (see ENTITLEMENT_KEYS): same snapshot layers, default ON; the plan default is applied by the caller. Never a safety control (ADR-025). */
  evaluateEntitlement(key: (typeof ENTITLEMENT_KEYS)[number], ctx: FlagContext = {}): FlagDecision {
    return flagGate.evaluateEntitlement(this.effective(), ENTITLEMENT_KEYS, key, normaliseCtx(ctx), { safetyKeys: SAFETY_CONTROL_IDS });
  }

  isEnabled(key: string, ctx: FlagContext = {}): boolean {
    return this.evaluate(key, ctx).enabled;
  }
}
