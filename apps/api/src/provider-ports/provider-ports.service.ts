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

/**
 * Lab host for the shared provider ports. The host itself (adapter choice per organisation, secret references, OFF = never a fallback, the guarded runtime call) is
 * @kiorex/engines `providers.ProviderHost`; Lab supplies only the configuration source (the per-family switch below, until per-organisation settings exist), the Prisma
 * stores and the HTTP mapping. No vendor adapter is configured, so nothing is ever LIVE from this service unless a test injects a host configuration.
 */
@Injectable()
export class ProviderPortsService {
  private host!: providers.ProviderHost;
  private readonly stores: { audit: providers.AuditSink; idem: providers.IdempotencyStore };
  constructor(@Inject(PrismaService) prisma: PrismaService, @Inject(AuditService) audit: AuditService) {
    this.stores = { audit: new AuditLogSink(audit), idem: new PrismaIdempotency(prisma) };
    this.reset();
  }

  /** The default configuration source: the env switch. off = OFF (null), simulated = the engine fixture; anything else fails closed. Simulated is refused in production. */
  private configFor = async (_orgId: string, family: string): Promise<providers.ProviderConfig | null> => {
    const key = (Object.keys(PORT_SWITCHES) as PortFamily[]).find((f) => f === family);
    if (!key) return null;
    if (this.mode(key) === "off") return null;
    if (process.env.NODE_ENV === "production") throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: "simulated provider ports are refused in production" });
    return { enabled: true, mode: "simulated", adapter: "", settings: {} };
  };

  private build(over: Partial<providers.HostOptions> = {}) {
    return new providers.ProviderHost({
      tenantSql: (async () => { throw new Error("Lab supplies Prisma stores; the Pg stores are not used"); }) as never,
      environment: process.env.NODE_ENV === "production" ? "prod" : "test",
      resolveConfig: this.configFor,
      env: process.env,
      audit: this.stores.audit,
      idem: this.stores.idem,
      ...over,
    });
  }
  /** Back to the default host (env switches). */
  reset() { this.host = this.build(); }
  /** Test seam: a host with an injected configuration source, transport and environment (for example a live vendor adapter over recorded exchanges). Never called by production code. */
  useTestHost(over: Partial<providers.HostOptions>) { this.host = this.build(over); }
  get runtime() { return this.host.runtime; }

  mode(family: PortFamily): PortMode {
    const v = (process.env[PORT_SWITCHES[family]] ?? "off").trim().toLowerCase();
    if (v === "" || v === "off") return "off";
    if (v === "simulated") return "simulated";
    throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: `${PORT_SWITCHES[family]}=${v}: only off or simulated exist until a real provider adapter is configured` });
  }
  /** Synchronous switch check for hot paths (uploads, push). The host decides the adapter. */
  enabled(family: PortFamily): boolean { return this.mode(family) !== "off"; }
  assertEnabled(family: PortFamily): void {
    if (!this.enabled(family)) throw new ForbiddenException({ code: "FEATURE_DISABLED", key: PORT_SWITCHES[family] });
  }

  async run<P extends providers.ProviderPort, R>(family: PortFamily, fam: providers.FamilyDef<P>, ctx: providers.TenantCtx, operation: string, input: { idempotencyKey?: string }, call: (port: P) => Promise<R>): Promise<providers.Stamped<R>> {
    this.assertEnabled(family);
    try {
      return await this.host.call(fam, { orgId: ctx.tenantId, actor: ctx.actor, correlationId: ctx.correlationId }, operation, call, { idempotencyKey: input.idempotencyKey });
    } catch (e) {
      if (e instanceof HttpException) throw e;
      if (e instanceof providers.ProviderFlagOff) throw new ForbiddenException({ code: "FEATURE_DISABLED", key: PORT_SWITCHES[family] });
      if (e instanceof providers.ProviderNotConfigured) throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: e.message });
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
