import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { flagGate } from "@kiorly/engines";
import { ENTITLEMENT_KEYS, EVALUATED_FLAG_DEFINITIONS, FLAG_DEFINITIONS } from "./feature-flag-keys";
import { signControlPlaneRequest, verifySnapshot } from "@kiorly/contracts";
import type { FlagSnapshot } from "./flag-snapshot";
import { SAFETY_CONTROL_IDS } from "./safety-controls";
import { applyLaunchLockedHold, cacheStateOf, parseGateSatisfiedMaxStaleMs, parseMaxStaleMs, type FlagCacheState } from "./flag-stale-bound";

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
  /** AH-C4 G3: bodies (fetched or persisted) rejected for a missing or invalid signature since boot. */
  rejectedSnapshots = 0;
  /** AH-C4 G4: when the current snapshot was last confirmed by the origin (fetch, 304, push, or the persisted row). Null = never. */
  private fetchedAt: Date | null = null;

  constructor(@Optional() @Inject(PrismaService) private readonly prisma?: PrismaService) {}

  /** Restores the last good snapshot from FlagSnapshotCache so a restart never loses flag state while the control plane is down. */
  async loadPersisted(): Promise<boolean> {
    if (!this.prisma) return false;
    try {
      const row = await this.prisma.flagSnapshotCache.findUnique({ where: { product: "kiorly-lab" } });
      if (!row) return false;
      const body = row.body as unknown as FlagSnapshot;
      // AH-C4 G3: a persisted copy is trusted only when its signature verifies against the product secret; otherwise it is ignored
      // (cold start on code defaults, launch-locked OFF). Without a configured secret the copy cannot be checked and is kept.
      const secret = process.env.KIORLY_PRODUCT_SECRET;
      if (secret && !verifySnapshot(secret, body as never)) {
        this.rejectedSnapshots++;
        this.log.warn("persisted flag snapshot failed signature verification: ignored (starting cold)");
        return false;
      }
      this.snapshot = body;
      this.etag = row.etag;
      this.fetchedAt = row.fetchedAt ?? null;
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
      this.log.warn(`could not persist flag snapshot: ${(e as Error).message}`);
    }
  }

  async onModuleInit() {
    await this.loadPersisted();
    if (process.env.FLAGS_POLL_ENABLED === "true") {
      void this.refresh();
      this.timer = setInterval(() => void this.refresh(), Number(process.env.FLAGS_POLL_INTERVAL_MS ?? 30_000));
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
  }

  /** AH-C4 G4 (opt-in, `KIORLY_FLAGS_MAX_STALE_MS` unset = no bound): COLD / FRESH / EXPIRED, or UNMANAGED when no control plane is configured. */
  cacheState(now = Date.now()): FlagCacheState {
    return cacheStateOf({ managed: !!process.env.KIORLY_FLAGS_URL, hasSnapshot: this.snapshot != null, ageMs: this.ageMs(now), maxStaleMs: parseMaxStaleMs(process.env.KIORLY_FLAGS_MAX_STALE_MS) });
  }

  private ageMs(now: number): number | null { return this.fetchedAt ? now - this.fetchedAt.getTime() : null; }

  /** Read-only status for diagnostics (no flag values). */
  meta(now = Date.now()) {
    const base = parseMaxStaleMs(process.env.KIORLY_FLAGS_MAX_STALE_MS);
    const ext = parseGateSatisfiedMaxStaleMs(process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS, base);
    const age = this.ageMs(now);
    return { version: this.snapshot?.version ?? null, cacheState: this.cacheState(now), ageSeconds: age == null ? null : Math.floor(age / 1000), maxStaleSeconds: base == null ? null : Math.floor(base / 1000), gateSatisfiedMaxStaleSeconds: ext == null ? null : Math.floor(ext / 1000), rejectedSnapshots: this.rejectedSnapshots };
  }

  /** The snapshot as the evaluator sees it: the stored one, or (EXPIRED only) a copy with held launch-locked flags closed. */
  private effectiveSnapshot(now = Date.now()): FlagSnapshot | null {
    const base = parseMaxStaleMs(process.env.KIORLY_FLAGS_MAX_STALE_MS);
    if (base == null) return this.snapshot; // default: untouched
    return applyLaunchLockedHold(this.snapshot, { state: this.cacheState(now), ageMs: this.ageMs(now), extMs: parseGateSatisfiedMaxStaleMs(process.env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS, base), isLockedDefault: (k) => EVALUATED_FLAG_DEFINITIONS.find((d) => d.key === k)?.launchLocked === true });
  }

  getSnapshotVersion(): string | number | null {
    return this.snapshot?.version ?? null;
  }

  /** Poll once with If-None-Match. Failures keep the last good snapshot. */
  async refresh(fetchImpl: typeof fetch = fetch): Promise<"updated" | "not-modified" | "failed"> {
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
      const res = await fetchImpl(url, { headers });
      if (res.status === 304) { this.fetchedAt = new Date(); return "not-modified"; }
      if (!res.ok) throw new Error(`snapshot HTTP ${res.status}`);
      const body = (await res.json()) as FlagSnapshot;
      // AH-C4 G3: an unsigned body is rejected like a badly signed one (the last good snapshot is kept).
      if (!verifySnapshot(secret, body as never)) {
        this.rejectedSnapshots++;
        throw new Error(body.signature ? "snapshot signature invalid" : "snapshot unsigned");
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
    return flagGate.evaluateEntitlement(this.snapshot, ENTITLEMENT_KEYS, key, normaliseCtx(ctx), { safetyKeys: SAFETY_CONTROL_IDS });
  }

  isEnabled(key: string, ctx: FlagContext = {}): boolean {
    return this.evaluate(key, ctx).enabled;
  }
}
