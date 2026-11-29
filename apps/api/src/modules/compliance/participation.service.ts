import { ConflictException, Inject, Injectable } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { FacilityService } from "./facility.service";

export interface Switches { marketplace: boolean; verificationNetwork: boolean; b2bReferral: boolean }
/** Effective switches. Never touched (participationSetAt null): a connected tenant keeps its marketplace behaviour, everything else is off. */
export function effectiveSwitches(t: { integrationMode: "STANDALONE" | "INTEGRATED"; marketplaceEnabled: boolean; verificationNetworkEnabled: boolean; b2bReferralEnabled: boolean; participationSetAt: Date | null }): Switches {
  if (!t.participationSetAt) return { marketplace: t.integrationMode === "INTEGRATED", verificationNetwork: false, b2bReferral: false };
  return { marketplace: t.integrationMode === "INTEGRATED" && t.marketplaceEnabled, verificationNetwork: t.verificationNetworkEnabled, b2bReferral: t.b2bReferralEnabled };
}

/**
 * D-L05 (ADR-087): three independent participation switches. Turning one ON needs a VERIFIED facility (nothing is presented to a network without evidence) and, for the
 * marketplace, connected mode. Turning one OFF is always allowed and never deletes a record: patients, orders, invoices, reports and the audit trail all stay;
 * in-flight marketplace orders keep their normal flow, only NEW bookings are refused.
 */
@Injectable()
export class ParticipationService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(FacilityService) private readonly facility: FacilityService) {}

  async get(orgId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId } });
    const f = await this.facility.orgState(orgId);
    const sw = effectiveSwitches(t);
    const inFlight = await this.prisma.labOrder.count({ where: { orgId, source: "KIOREX_BOOKING", status: { notIn: ["CANCELLED", "RELEASED"] } } });
    return { integrationMode: t.integrationMode, switches: sw, legacyDefault: !t.participationSetAt, facility: f, marketplaceBlockedByFacility: sw.marketplace && f.blocking, inFlightMarketplaceOrders: inFlight };
  }

  /** Used by the integration intake: may this organisation take NEW marketplace business now? */
  async marketplaceGate(orgId: string): Promise<{ ok: true } | { ok: false; code: "MARKETPLACE_DISABLED" | "FACILITY_NOT_ELIGIBLE" }> {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId } });
    if (!effectiveSwitches(t).marketplace) return { ok: false, code: "MARKETPLACE_DISABLED" };
    if ((await this.facility.orgState(orgId)).blocking) return { ok: false, code: "FACILITY_NOT_ELIGIBLE" };
    return { ok: true };
  }

  async set(u: AuthUser, b: Partial<Switches>) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    const cur = effectiveSwitches(t);
    const next: Switches = { marketplace: b.marketplace ?? cur.marketplace, verificationNetwork: b.verificationNetwork ?? cur.verificationNetwork, b2bReferral: b.b2bReferral ?? cur.b2bReferral };
    const turningOn = (Object.keys(next) as (keyof Switches)[]).filter((k) => next[k] && !cur[k]);
    if (turningOn.includes("marketplace") && t.integrationMode !== "INTEGRATED") throw new ConflictException({ code: "STANDALONE_MODE", message: "the marketplace needs connected mode" });
    if (turningOn.length) {
      const f = await this.facility.orgState(u.orgId);
      if (f.state !== "VERIFIED") throw new ConflictException({ code: "FACILITY_NOT_VERIFIED", state: f.state ?? "NONE", message: "a network can be joined only with a verified facility" });
    }
    await this.prisma.tenant.update({ where: { id: u.orgId }, data: { marketplaceEnabled: next.marketplace, verificationNetworkEnabled: next.verificationNetwork, b2bReferralEnabled: next.b2bReferral, participationSetAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "participation.set", entityType: "Tenant", entityId: u.orgId, meta: { from: cur, to: next } });
    return this.get(u.orgId);
  }

  async assertB2b(orgId: string) {
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId } });
    if (!effectiveSwitches(t).b2bReferral) throw new ConflictException({ code: "B2B_REFERRAL_DISABLED" });
    if ((await this.facility.orgState(orgId)).blocking) throw new ConflictException({ code: "FACILITY_NOT_ELIGIBLE" });
  }
}
