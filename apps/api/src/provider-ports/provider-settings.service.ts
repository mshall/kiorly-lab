import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { makerChecker, providers } from "@kiorex/engines";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import type { AuthUser } from "../auth/auth.types";
import { MODE_RANK, PORT_FAMILIES, PORT_SWITCHES, type PortFamily, ProviderPortsService } from "./provider-ports.service";

export interface SettingsInput { mode?: unknown; adapter?: unknown; settings?: unknown; reason?: unknown }

/**
 * Per-organisation provider settings (owner and lab director only, `providers.manage`). The row lives in the engine's provider_settings table and is read and written with
 * the engine's pgConfigStore, savePgSettings and validateProviderDocument; settings hold plain values and `env:NAME` secret references only. A move to LIVE (or any change
 * while LIVE) needs a stated reason and a second person: the requester can never approve (engine makerChecker). The env switch stays the kill switch and ceiling (see
 * ProviderPortsService.configFor): env off always wins, and nothing ever falls back from one mode to another.
 */
@Injectable()
export class ProviderSettingsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(ProviderPortsService) private readonly ports: ProviderPortsService) {}

  private family(f: string): PortFamily { if (!(PORT_FAMILIES as string[]).includes(f)) throw new NotFoundException({ code: "UNKNOWN_FAMILY", families: PORT_FAMILIES }); return f as PortFamily; }
  private doc(family: string, i: SettingsInput) { return { [family]: { mode: i.mode, adapter: i.adapter ?? "", settings: i.settings ?? {} } }; }
  private validate(family: string, i: SettingsInput) {
    const problems = providers.validateProviderDocument(this.doc(family, i), PORT_FAMILIES);
    if (problems.length) throw new BadRequestException({ code: "INVALID_INPUT", problems });
    const fam = ({ bank_feed: providers.bank.bankFeedFamily, lab_analyser: providers.lab.labAnalyserFamily, malware_scan: providers.malware.malwareFamily, push: providers.push.pushFamily } as Record<string, providers.FamilyDef>)[family]!;
    if (i.mode !== "simulated" && !fam.vendors[String(i.adapter)]) throw new BadRequestException({ code: "INVALID_INPUT", problems: [`${family}.adapter must be one of ${Object.keys(fam.vendors).join(", ")}`] });
  }

  async list(u: AuthUser) {
    const rows = await this.prisma.providerSetting.findMany({ where: { orgId: u.orgId } });
    const pending = await this.prisma.providerChangeRequest.findMany({ where: { orgId: u.orgId, state: "PENDING" }, orderBy: { createdAt: "desc" } });
    const status = this.ports.status();
    return {
      environment: this.ports.environment,
      families: PORT_FAMILIES.map((family) => {
        const r = rows.find((x) => x.family === family); const env = status.find((s) => s.family === family)!;
        const mode = r?.mode ?? "simulated";
        const envMode = env.mode;
        const effective = envMode === "off" ? "off" : envMode === "invalid" ? "blocked" : MODE_RANK[mode as keyof typeof MODE_RANK] > MODE_RANK[envMode] ? "blocked" : mode;
        return { family, switch: PORT_SWITCHES[family], envMode, enabled: envMode !== "off" && envMode !== "invalid", mode, adapter: r?.adapter ?? "", settings: r?.settings ?? {}, effective, fidelity: env.fidelity, realProviderVerified: false as const, pendingRequest: pending.find((p) => p.family === family)?.id ?? null };
      }),
      breakers: this.ports.breakerStates(),
    };
  }

  async set(u: AuthUser, familyParam: string, i: SettingsInput) {
    const family = this.family(familyParam);
    this.validate(family, i);
    // a move to live, or any change that leaves it live, needs a reason and a second person; leaving live (to simulated or sandbox) is immediate
    if (i.mode === "live") {
      const reason = typeof i.reason === "string" ? i.reason.trim() : "";
      if (reason.length < 10 || reason.length > 500) throw new BadRequestException({ code: "REASON_REQUIRED", message: "a move to live needs a reason of 10 to 500 characters" });
      if (await this.prisma.providerChangeRequest.findFirst({ where: { orgId: u.orgId, family, state: "PENDING" } })) throw new ConflictException({ code: "REQUEST_PENDING", message: "a request for this family is already waiting for approval" });
      const r = await this.prisma.providerChangeRequest.create({ data: { orgId: u.orgId, family, mode: "live", adapter: String(i.adapter), settings: (i.settings ?? {}) as never, reason, requestedBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "providers.live_requested", entityType: "ProviderChangeRequest", entityId: r.id, meta: { family, adapter: String(i.adapter) } });
      return { family, pendingApproval: true as const, requestId: r.id, state: r.state };
    }
    await this.apply(u.orgId, family, { mode: String(i.mode), adapter: String(i.adapter ?? ""), settings: (i.settings ?? {}) as Record<string, string> }, u.staffId);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "providers.settings_changed", entityType: "ProviderSetting", entityId: `${u.orgId}/${family}`, meta: { family, mode: String(i.mode), adapter: String(i.adapter ?? "") } });
    return { family, mode: i.mode, adapter: i.adapter ?? "" };
  }

  /** The engine writes the row (validation included). */
  private apply(orgId: string, family: string, c: { mode: string; adapter: string; settings: Record<string, string> }, by: string) {
    return providers.savePgSettings(this.ports.tenantSql, orgId, family, { mode: c.mode as providers.Mode, adapter: c.adapter, settings: c.settings }, by, PORT_FAMILIES);
  }

  requests(u: AuthUser, q: { state?: string; family?: string }) {
    return this.prisma.providerChangeRequest.findMany({ where: { orgId: u.orgId, ...(q.state ? { state: q.state } : {}), ...(q.family ? { family: q.family } : {}) }, orderBy: { createdAt: "desc" }, take: 100 });
  }

  async approve(u: AuthUser, familyParam: string, id: string) {
    const family = this.family(familyParam);
    const r = await this.prisma.providerChangeRequest.findFirst({ where: { id, orgId: u.orgId, family } });
    if (!r) throw new NotFoundException({ code: "REQUEST_NOT_FOUND" });
    const v = makerChecker.decideMakerChecker({ state: r.state, makerId: r.requestedBy }, { id: u.staffId, qualified: true }, "PENDING");
    if (!v.ok) { if (v.code === "MAKER_CANNOT_CHECK") throw new ForbiddenException({ code: "REQUESTER_CANNOT_APPROVE", message: "the person who asked for live cannot approve it" }); throw new ConflictException({ code: "REQUEST_NOT_PENDING", message: `request is ${r.state}` }); }
    const won = await this.prisma.providerChangeRequest.updateMany({ where: { id, state: "PENDING" }, data: { state: "APPROVED", decidedBy: u.staffId, decidedAt: new Date() } });
    if (won.count !== 1) throw new ConflictException({ code: "REQUEST_NOT_PENDING", message: "already decided" });
    await this.apply(u.orgId, family, { mode: r.mode, adapter: r.adapter, settings: r.settings as Record<string, string> }, r.requestedBy);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "providers.live_approved", entityType: "ProviderChangeRequest", entityId: id, meta: { family, adapter: r.adapter, requestedBy: r.requestedBy } });
    return { family, mode: r.mode, adapter: r.adapter, requestId: id, state: "APPROVED" };
  }

  async reject(u: AuthUser, familyParam: string, id: string) {
    const family = this.family(familyParam);
    const done = await this.prisma.providerChangeRequest.updateMany({ where: { id, orgId: u.orgId, family, state: "PENDING" }, data: { state: "REJECTED", decidedBy: u.staffId, decidedAt: new Date() } });
    if (done.count !== 1) { if (!(await this.prisma.providerChangeRequest.findFirst({ where: { id, orgId: u.orgId } }))) throw new NotFoundException({ code: "REQUEST_NOT_FOUND" }); throw new ConflictException({ code: "REQUEST_NOT_PENDING" }); }
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "providers.live_rejected", entityType: "ProviderChangeRequest", entityId: id, meta: { family } });
    return { requestId: id, state: "REJECTED" };
  }
}
