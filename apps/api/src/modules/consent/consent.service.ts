import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { appConfig } from "../../config/app-config";
import { PrismaService } from "../../prisma/prisma.service";
import { PURPOSE_LAB_REFERRAL, SCOPES, decide, type Scope } from "./consent.logic";

/** E19 purpose-bound consent for cross-tenant sharing (lab-to-lab referral). Inert unless LAB_CONSENT_CHECK=on: with it off nothing is read, written or refused. */
@Injectable()
export class ConsentService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  enabled() { return appConfig.consentCheck(); }

  async decide(tenantId: string, patientId: string, granteeId: string, purpose: string, scope: Scope, now = new Date()) {
    const rows = await this.prisma.consentLedgerEntry.findMany({ where: { orgId: tenantId, patientId, granteeId, purpose } });
    return decide(rows, { tenantId, patientId, granteeId, purpose, scope, now });
  }

  /** The gate used in front of sharing. Returns allowed:true without touching the database when the check is off. */
  async gate(tenantId: string, patientId: string, granteeId: string, scope: Scope, purpose = PURPOSE_LAB_REFERRAL): Promise<{ allowed: boolean; reason: string; grantId?: string }> {
    if (!this.enabled()) return { allowed: true, reason: "consent check is off" };
    return this.decide(tenantId, patientId, granteeId, purpose, scope);
  }

  async assert(tenantId: string, patientId: string, granteeId: string, scope: Scope) {
    const d = await this.gate(tenantId, patientId, granteeId, scope);
    if (!d.allowed) throw new ForbiddenException({ code: "CONSENT_GRANT_REQUIRED", purpose: PURPOSE_LAB_REFERRAL, scope, message: "no active patient consent for this partner, purpose and scope" });
  }

  async grant(u: AuthUser, b: { patientId: string; granteeOrgId: string; scopes: string[]; expiresAt?: string; source?: string; purpose?: string }) {
    if (!this.enabled()) throw new ConflictException({ code: "CONSENT_CHECK_DISABLED", message: "the purpose-bound consent check is not switched on for this deployment" });
    const scopes = [...new Set(b.scopes)];
    if (!scopes.length || scopes.some((s) => !(SCOPES as readonly string[]).includes(s))) throw new BadRequestException({ code: "CONSENT_SCOPE_INVALID", allowed: SCOPES });
    const purpose = b.purpose ?? PURPOSE_LAB_REFERRAL;
    if (purpose !== PURPOSE_LAB_REFERRAL) throw new BadRequestException({ code: "CONSENT_PURPOSE_INVALID", allowed: [PURPOSE_LAB_REFERRAL] });
    const expiresAt = b.expiresAt ? new Date(b.expiresAt) : null;
    if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())) throw new BadRequestException({ code: "CONSENT_EXPIRY_INVALID", message: "expiry must be in the future" });
    if (!(await this.prisma.patientRef.findFirst({ where: { id: b.patientId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "PATIENT_NOT_FOUND" });
    const partner = await this.prisma.labPartnership.findFirst({ where: { OR: [{ orgA: u.orgId, orgB: b.granteeOrgId }, { orgB: u.orgId, orgA: b.granteeOrgId }] } });
    if (!partner) throw new NotFoundException({ code: "PARTNER_NOT_FOUND" });
    const row = await this.prisma.consentLedgerEntry.create({ data: { orgId: u.orgId, kind: "GRANTED", grantId: `cg_${crypto.randomUUID()}`, patientId: b.patientId, granteeId: b.granteeOrgId, purpose, scopes, at: new Date(), expiresAt, actorId: u.staffId, source: b.source ?? null } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "consent.granted", entityType: "ConsentLedgerEntry", entityId: row.grantId, meta: { patientId: b.patientId, granteeId: b.granteeOrgId, purpose, scopes, expiresAt: expiresAt?.toISOString() ?? null } });
    return row;
  }

  async revoke(u: AuthUser, grantId: string) {
    if (!this.enabled()) throw new ConflictException({ code: "CONSENT_CHECK_DISABLED" });
    const g = await this.prisma.consentLedgerEntry.findFirst({ where: { orgId: u.orgId, grantId, kind: "GRANTED" } });
    if (!g) throw new NotFoundException({ code: "CONSENT_GRANT_NOT_FOUND" });
    if (await this.prisma.consentLedgerEntry.findFirst({ where: { orgId: u.orgId, grantId, kind: "REVOKED" } })) throw new ConflictException({ code: "CONSENT_ALREADY_REVOKED" });
    const row = await this.prisma.consentLedgerEntry.create({ data: { orgId: u.orgId, kind: "REVOKED", grantId, patientId: g.patientId, granteeId: g.granteeId, purpose: g.purpose, scopes: g.scopes, at: new Date(), actorId: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "consent.revoked", entityType: "ConsentLedgerEntry", entityId: grantId, meta: { patientId: g.patientId, granteeId: g.granteeId } });
    return { grantId, revokedAt: row.at };
  }

  /** History of a patient's grants and revocations in this organisation (the ledger, never rewritten) with the state each grant is in now. */
  async list(orgId: string, patientId: string) {
    const rows = await this.prisma.consentLedgerEntry.findMany({ where: { orgId, patientId }, orderBy: { createdAt: "asc" } });
    const now = Date.now();
    return { enabled: this.enabled(), grants: rows.filter((r) => r.kind === "GRANTED").map((g) => {
      const rev = rows.find((r) => r.kind === "REVOKED" && r.grantId === g.grantId);
      const state = rev ? "REVOKED" : g.expiresAt && g.expiresAt.getTime() <= now ? "EXPIRED" : "ACTIVE";
      return { grantId: g.grantId, granteeId: g.granteeId, purpose: g.purpose, scopes: g.scopes, grantedAt: g.at, expiresAt: g.expiresAt, revokedAt: rev?.at ?? null, source: g.source, state };
    }) };
  }
}
