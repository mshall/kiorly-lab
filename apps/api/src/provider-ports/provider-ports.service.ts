import { ForbiddenException, HttpException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { providers } from "@kiorex/engines";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";

/** The provider-port switches. All OFF by default. `simulated` runs the engine's deterministic FIXTURE adapter (results stamped SIMULATED, never reaches a vendor, refused in production); `live` needs a configured vendor adapter, which does not exist yet. */
export const PORT_SWITCHES = { bank_feed: "LAB_PROVIDER_BANK_FEED", lab_analyser: "LAB_PROVIDER_ANALYSER", malware_scan: "LAB_PROVIDER_MALWARE_SCAN", push: "LAB_PROVIDER_PUSH" } as const;
export type PortFamily = keyof typeof PORT_SWITCHES;
export type PortMode = "off" | "simulated";

/** Prisma store for the engine's idempotency port (tenant-scoped). */
export class PrismaIdempotency implements providers.IdempotencyStore {
  constructor(private readonly prisma: PrismaService) {}
  private key = (k: { tenantId: string; family: string; adapterId: string; keyHash: string }) => ({ orgId: k.tenantId, family: k.family, adapterId: k.adapterId, keyHash: k.keyHash });
  async begin(k: { tenantId: string; family: string; adapterId: string; keyHash: string }) {
    try { await this.prisma.providerIdempotency.create({ data: this.key(k) }); return { isNew: true as const }; }
    catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
      const r = await this.prisma.providerIdempotency.findUniqueOrThrow({ where: { orgId_family_adapterId_keyHash: this.key(k) } });
      return { isNew: false as const, record: { state: r.state as providers.IdemRecord["state"], vendorRef: r.vendorRef ?? undefined } };
    }
  }
  async finish(k: { tenantId: string; family: string; adapterId: string; keyHash: string }, state: "DONE" | "FAILED", vendorRef?: string) {
    await this.prisma.providerIdempotency.update({ where: { orgId_family_adapterId_keyHash: this.key(k) }, data: { state, vendorRef: vendorRef ?? null } });
  }
}

/** The engine's audit sink onto Lab's append-only AuditLog: ids and codes only (the engine sanitises every field). */
export class AuditLogSink implements providers.AuditSink {
  constructor(private readonly audit: AuditService) {}
  async record(e: providers.AuditEvent) {
    const s = providers.sanitizeAudit(e);
    await this.audit.record({ orgId: s.tenantId, actorId: null, action: `provider.${s.direction.toLowerCase()}`, entityType: "ProviderCall", entityId: `${s.family}/${s.adapterId}`, meta: { operation: s.operation, outcome: s.outcome, mode: s.mode, provenance: s.provenance, errorCode: s.errorCode, attempts: s.attempts, httpStatus: s.httpStatus } });
  }
}

interface Override { def: providers.AdapterDef; adapter: providers.ProviderPort; mode: providers.Mode }
const refuse = async () => { throw new providers.ProviderCallError("NOT_CONFIGURED"); };

/**
 * Lab host for the shared provider ports (@kiorex/engines providers). Thin: the runtime (idempotency, circuit breaker, retries, audit, provenance), the families and the fixture
 * adapters are the engine's. Lab adds the per-family switch, the stores and the HTTP mapping. No vendor adapter is configured here, so nothing is ever LIVE from this service.
 */
@Injectable()
export class ProviderPortsService {
  readonly runtime: providers.ProviderRuntime;
  private readonly overrides = new Map<string, Override>();
  constructor(@Inject(PrismaService) prisma: PrismaService, @Inject(AuditService) audit: AuditService) {
    this.runtime = new providers.ProviderRuntime({ audit: new AuditLogSink(audit), idem: new PrismaIdempotency(prisma) });
  }

  mode(family: PortFamily): PortMode {
    const v = (process.env[PORT_SWITCHES[family]] ?? "off").trim().toLowerCase();
    if (v === "" || v === "off") return "off";
    if (v === "simulated") return "simulated";
    throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: `${PORT_SWITCHES[family]}=${v}: only off or simulated exist until a real provider adapter is configured` });
  }
  enabled(family: PortFamily): boolean { return this.mode(family) !== "off" || this.overrides.has(family); }
  assertEnabled(family: PortFamily): void {
    if (!this.enabled(family)) throw new ForbiddenException({ code: "FEATURE_DISABLED", key: PORT_SWITCHES[family] });
    if (!this.overrides.has(family) && process.env.NODE_ENV === "production") throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: "simulated provider ports are refused in production" });
  }

  /** Test seam: a vendor adapter built against recorded exchanges (the engine's own harness), run in the mode the test names. Never used in production code paths. */
  setOverride(family: PortFamily, def: providers.AdapterDef, adapter: providers.ProviderPort, mode: providers.Mode) { this.overrides.set(family, { def, adapter, mode }); }
  clearOverrides() { this.overrides.clear(); }

  async run<P extends providers.ProviderPort, R>(family: PortFamily, fam: providers.FamilyDef<P>, ctx: providers.TenantCtx, operation: string, input: { idempotencyKey?: string }, call: (port: P) => Promise<R>): Promise<providers.Stamped<R>> {
    this.assertEnabled(family);
    const o = this.overrides.get(family);
    const def = (o?.def ?? fam.fixture) as providers.AdapterDef<P>;
    const mode: providers.Mode = o?.mode ?? "simulated";
    // the engine only lets a LIVE adapter run in prod: the test seam presents the override as a prod-environment live adapter
    const environment: providers.Environment = o?.mode === "live" || process.env.NODE_ENV === "production" ? "prod" : "test";
    const port = (o?.adapter as P | undefined) ?? def.build({ mode, environment, values: {}, transport: refuse as never, stream: refuse as never, http2: refuse as never, now: Date.now, extra: {} });
    try {
      return await this.runtime.invoke({ meta: def.meta, mode, environment, ctx, operation, idempotencyKey: input.idempotencyKey, readOnly: fam.readOnly.includes(operation) }, () => call(port));
    } catch (e) {
      if (e instanceof HttpException) throw e;
      if (e instanceof providers.ProviderCallError) throw new ServiceUnavailableException({ code: e.code, retryable: e.retryable });
      throw e;
    }
  }

  status() {
    return (Object.keys(PORT_SWITCHES) as PortFamily[]).map((family) => {
      let mode: PortMode | "invalid" = "off";
      try { mode = this.mode(family); } catch { mode = "invalid"; }
      return { family, switch: PORT_SWITCHES[family], mode, fidelity: "FIXTURE_TESTED" as const, realProviderVerified: false as const, liveAdapterConfigured: false };
    });
  }
}
