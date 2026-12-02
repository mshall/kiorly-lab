import { ForbiddenException, HttpException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { providers } from "@kiorex/engines";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";

/** The provider-port switches. All OFF by default. `simulated` runs the engine's deterministic FIXTURE adapter (results stamped SIMULATED, never reaches a vendor, refused in production); `live` needs a configured vendor adapter, which does not exist yet. */
export const PORT_SWITCHES = { bank_feed: "LAB_PROVIDER_BANK_FEED", lab_analyser: "LAB_PROVIDER_ANALYSER", malware_scan: "LAB_PROVIDER_MALWARE_SCAN", push: "LAB_PROVIDER_PUSH" } as const;
export type PortFamily = keyof typeof PORT_SWITCHES;
/** The env switch is the outer kill switch and the ceiling: off < simulated < sandbox < live. An organisation's mode above it fails closed; env off always wins. */
export type PortMode = "off" | "simulated" | "sandbox" | "live";
export const MODE_RANK: Record<PortMode, number> = { off: 0, simulated: 1, sandbox: 2, live: 3 };
export const PORT_FAMILIES = Object.keys(PORT_SWITCHES) as PortFamily[];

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

/** The engine's TenantSql over Prisma: one transaction per call, rows for reads, a count for writes. The settings JSON string is cast to jsonb (Prisma binds text; node-postgres lets the server infer). */
export const prismaTenantSql = (prisma: PrismaService): providers.TenantSql => (_orgId, fn) => prisma.$transaction(async (tx) => fn(async (text, params = []) => {
  const sql = text.replace(/values\(\$1,\$2,\$3,\$4,\$5,\$6\)/, "values($1,$2,$3,$4,$5::jsonb,$6)");
  if (/^\s*(select|with)\b/i.test(sql) || /\breturning\b/i.test(sql)) { const rows = (await tx.$queryRawUnsafe(sql, ...params)) as any[]; return { rows, rowCount: rows.length }; }
  return { rows: [], rowCount: await tx.$executeRawUnsafe(sql, ...params) };
}));

/**
 * Lab host for the shared provider ports. The host itself (adapter choice per organisation, secret references, OFF = never a fallback, the guarded runtime call) is
 * @kiorex/engines `providers.ProviderHost`; Lab supplies only the configuration source (the per-family switch below, until per-organisation settings exist), the Prisma
 * stores and the HTTP mapping. No vendor adapter is configured, so nothing is ever LIVE from this service unless a test injects a host configuration.
 */
@Injectable()
export class ProviderPortsService {
  private host!: providers.ProviderHost;
  private readonly stores: { audit: providers.AuditSink; idem: providers.IdempotencyStore };
  readonly tenantSql: providers.TenantSql;
  constructor(@Inject(PrismaService) prisma: PrismaService, @Inject(AuditService) audit: AuditService) {
    this.stores = { audit: new AuditLogSink(audit), idem: new PrismaIdempotency(prisma) };
    this.tenantSql = prismaTenantSql(prisma);
    this.reset();
  }
  get environment(): providers.Environment { return process.env.NODE_ENV === "production" ? "prod" : "test"; }

  /**
   * Configuration source: the env switch is the outer kill switch and ceiling (off = OFF, whatever the organisation saved); inside it the organisation's row in provider_settings
   * (engine pgConfigStore; no row = simulated). A saved mode above the ceiling, and simulated in production, fail closed. There is no fallback between modes.
   */
  private configFor = async (orgId: string, family: string): Promise<providers.ProviderConfig | null> => {
    const key = PORT_FAMILIES.find((f) => f === family);
    if (!key) return null;
    const ceiling = this.mode(key);
    if (ceiling === "off") return null;
    const cfg = await providers.pgConfigStore(this.tenantSql, async () => true)(orgId, family);
    if (!cfg) return null;
    if (MODE_RANK[cfg.mode] > MODE_RANK[ceiling]) throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: `${PORT_SWITCHES[key]}=${ceiling} is below the organisation's ${cfg.mode} setting` });
    if (cfg.mode === "simulated" && process.env.NODE_ENV === "production") throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: "simulated provider ports are refused in production" });
    return cfg;
  };

  private build(over: Partial<providers.HostOptions> = {}) {
    return new providers.ProviderHost({
      tenantSql: this.tenantSql,
      environment: this.environment,
      resolveConfig: this.configFor,
      env: process.env,
      http: providers.makeFetchTransport(fetch),
      audit: this.stores.audit,
      idem: this.stores.idem,
      ...over,
    });
  }
  /** Back to the default host (env switches). */
  reset() { this.host = this.build(); }
  /** Test seam: a host with an injected configuration source, transport and environment (for example a live vendor adapter over recorded exchanges). Never called by production code. */
  useTestHost(over: Partial<providers.HostOptions>) { this.host = this.build(over); }
  breakerStates() { return this.host.runtime.breakerStates(); }
  get runtime() { return this.host.runtime; }

  /** The env switch value (the ceiling). Anything but off, simulated, sandbox or live fails closed. */
  mode(family: PortFamily): PortMode {
    const v = (process.env[PORT_SWITCHES[family]] ?? "off").trim().toLowerCase();
    if (v === "") return "off";
    if (v === "off" || v === "simulated" || v === "sandbox" || v === "live") return v;
    throw new ServiceUnavailableException({ code: "NOT_CONFIGURED", message: `${PORT_SWITCHES[family]}=${v}: expected off, simulated, sandbox or live` });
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
      return { family, switch: PORT_SWITCHES[family], mode, fidelity: "FIXTURE_TESTED" as const, realProviderVerified: false as const };
    });
  }
}
