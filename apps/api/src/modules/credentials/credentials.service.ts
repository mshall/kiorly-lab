import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { credentialExpiry } from "@kiorly/engines";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import type { Db } from "../../common/db";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { MobilePushService } from "../../adapters/mobile-push.adapter";
import { OutboxService } from "../../outbox/outbox.service";
import { PrismaService } from "../../prisma/prisma.service";
import { LAB_CREDENTIAL_KINDS, LAB_REMINDER_DAYS, eventKind, labRestrictions, toEngine, today, type CredentialRow, type LabCapability } from "./credential-rules";

export const CREDENTIAL_REGISTER_FLAG = "lab.credential_register";
export const CREDENTIAL_EVENTS_FLAG = "lab.credential_events";
/** OB-28 (contracts 1.72.0): the Lab's credential state changes, ids, kinds, states and dates only (no names, no licence numbers). */
export const PROVIDER_CREDENTIAL_STATUS_CHANGED = "ProviderCredentialStatusChanged";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SYSTEM = "system:credentials";

export interface CredentialInput { kind: string; issuer: string; number: string; scope?: string; issuedOn?: string; expiresOn?: string; documentRef?: string }

/**
 * OB-27 staff credential register on @kiorly/engines credentialExpiry, behind lab.credential_register (launch-locked, OFF: the Lab then works exactly as
 * before). Professional licences and lab-scientist registrations are entered by one admin and verified by another (never the holder, never the person
 * who entered them; the database refuses it too). Regulated acts ask `assertCapability`: each act is decided on its own credentials, so a lapsed
 * credential restricts only what it backs (credential-rules.ts). Reminders at 90/60/30/14/7/0 days are raised once each by the daily pass. With
 * lab.credential_events also on, every state change goes out as ProviderCredentialStatusChanged through the outbox in the same transaction (OB-28).
 */
@Injectable()
export class CredentialsService {
  private readonly log = new Logger(CredentialsService.name);
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Optional() @Inject(MobilePushService) private readonly push?: MobilePushService,
  ) {}

  private async flagOn(key: string, orgId: string, db: Db = this.prisma) {
    const t = await db.tenant.findUnique({ where: { id: orgId }, select: { marketCode: true } });
    return !!t && this.flags.evaluate(key, { orgId, market: t.marketCode }).enabled;
  }
  enabled(orgId: string, db?: Db) { return this.flagOn(CREDENTIAL_REGISTER_FLAG, orgId, db); }
  private async gate(orgId: string) { if (!(await this.enabled(orgId))) throw new ForbiddenException({ code: "FEATURE_DISABLED", key: CREDENTIAL_REGISTER_FLAG }); }

  // ------------------------------------------------------------------ the gate regulated acts call
  /**
   * Throws 403 CREDENTIAL_REQUIRED when the staff member does not hold `capability` today. A no-op while lab.credential_register is off (behaviour as
   * before). `staffId` is the person whose credential backs the act: the actor, or for a release the report's signatory.
   */
  async assertCapability(orgId: string, staffId: string, capability: LabCapability, db: Db = this.prisma): Promise<void> {
    if (!(await this.enabled(orgId, db))) return;
    const rows = await db.staffCredential.findMany({ where: { orgId, staffId } });
    const r = labRestrictions(rows, { orgId, staffId, on: today() });
    const hit = r.restricted.find((x) => x.capability === capability);
    if (hit) throw new ForbiddenException({ code: "CREDENTIAL_REQUIRED", capability, reasons: hit.reasons, message: "a valid, verified credential is required for this act (staff credential register)" });
  }

  async capabilities(orgId: string, staffId: string, on = today()) {
    const rows = await this.prisma.staffCredential.findMany({ where: { orgId, staffId } });
    return labRestrictions(rows, { orgId, staffId, on });
  }

  // ------------------------------------------------------------------ register (maker-checker)
  async register(u: AuthUser, staffId: string, b: CredentialInput) {
    await this.gate(u.orgId);
    if (!(LAB_CREDENTIAL_KINDS as readonly string[]).includes(b.kind)) throw new BadRequestException({ code: "CREDENTIAL_KIND_INVALID" });
    for (const d of [b.issuedOn, b.expiresOn]) if (d !== undefined && (!ISO_DAY.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)))) throw new BadRequestException({ code: "DATE_INVALID", message: "dates are YYYY-MM-DD" });
    if (b.issuedOn && b.expiresOn && b.expiresOn < b.issuedOn) throw new BadRequestException({ code: "DATE_INVALID", message: "expiry before issue" });
    const staff = await this.prisma.staffUser.findFirst({ where: { id: staffId, orgId: u.orgId }, select: { id: true } });
    if (!staff) throw new NotFoundException({ code: "STAFF_NOT_FOUND" });
    const row = await this.prisma.staffCredential.create({ data: { orgId: u.orgId, staffId, kind: b.kind, issuer: b.issuer.trim(), number: b.number.trim(), scope: b.scope?.trim() || null, issuedOn: b.issuedOn ?? null, expiresOn: b.expiresOn ?? null, documentRef: b.documentRef ?? null, enteredBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "credential.registered", entityType: "StaffCredential", entityId: row.id, meta: { staffId, kind: b.kind, expiresOn: b.expiresOn ?? null } });
    return this.view(row);
  }

  /** The checker: a different admin confirms the credential against the issuer. Concurrent decisions on one credential: exactly one wins. */
  async verify(u: AuthUser, id: string) {
    await this.gate(u.orgId);
    return this.decide(u, id, "VERIFIED", (row) => {
      try { credentialExpiry.verify(toEngine(row), { verifierRef: u.staffId, at: new Date().toISOString(), on: today() }); }
      catch (e) { throw new ConflictException({ code: /own credential/.test((e as Error).message) ? "SELF_VERIFICATION" : "CREDENTIAL_NOT_VERIFIABLE", message: (e as Error).message }); }
    });
  }
  async reject(u: AuthUser, id: string, reason: string) {
    await this.gate(u.orgId);
    return this.decide(u, id, "REJECTED", () => undefined, reason);
  }
  /** Withdraws a credential (UNVERIFIED or VERIFIED), e.g. a licence the regulator suspended. Not maker-checker: removing a right is never blocked. */
  async revoke(u: AuthUser, id: string, reason: string) {
    await this.gate(u.orgId);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.staffCredential.findFirst({ where: { id, orgId: u.orgId } });
      if (!row) throw new NotFoundException({ code: "CREDENTIAL_NOT_FOUND" });
      const r = await tx.staffCredential.updateMany({ where: { id, status: { in: ["UNVERIFIED", "VERIFIED"] } }, data: { status: "REVOKED", decisionReason: reason.trim().slice(0, 300) } });
      if (r.count === 0) throw new ConflictException({ code: "CREDENTIAL_NOT_REVOCABLE", status: row.status });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "credential.revoked", entityType: "StaffCredential", entityId: id, meta: { staffId: row.staffId, kind: row.kind } }, tx);
      await this.emit(tx, row, "REVOKED", u.staffId, `evt_labcred_${id}_REVOKED`);
      return this.view({ ...row, status: "REVOKED" });
    });
  }

  private async decide(u: AuthUser, id: string, to: "VERIFIED" | "REJECTED", check: (row: CredentialRow) => void, reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.staffCredential.findFirst({ where: { id, orgId: u.orgId } });
      if (!row) throw new NotFoundException({ code: "CREDENTIAL_NOT_FOUND" });
      if (row.status !== "UNVERIFIED") throw new ConflictException({ code: "CREDENTIAL_ALREADY_DECIDED", status: row.status });
      if (row.enteredBy === u.staffId) throw new ConflictException({ code: "MAKER_CHECKER", message: "a credential is verified by a different admin than the one who entered it" });
      if (row.staffId === u.staffId) throw new ConflictException({ code: "SELF_VERIFICATION", message: "a staff member cannot decide on their own credential" });
      check(row);
      const r = await tx.staffCredential.updateMany({ where: { id, status: "UNVERIFIED" }, data: { status: to, verifiedBy: u.staffId, verifiedAt: new Date(), ...(reason ? { decisionReason: reason.trim().slice(0, 300) } : {}) } });
      if (r.count === 0) throw new ConflictException({ code: "CREDENTIAL_ALREADY_DECIDED" });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: to === "VERIFIED" ? "credential.verified" : "credential.rejected", entityType: "StaffCredential", entityId: id, meta: { staffId: row.staffId, kind: row.kind } }, tx);
      await this.emit(tx, row, to, u.staffId, `evt_labcred_${id}_${to}`);
      return this.view({ ...row, status: to, verifiedBy: u.staffId });
    });
  }

  async list(u: AuthUser, q: { staffId?: string; status?: string }) {
    await this.gate(u.orgId);
    const rows = await this.prisma.staffCredential.findMany({ where: { orgId: u.orgId, ...(q.staffId ? { staffId: q.staffId } : {}), ...(q.status ? { status: q.status } : {}) }, orderBy: [{ staffId: "asc" }, { enteredAt: "desc" }], take: 500 });
    return rows.map((r) => this.view(r));
  }
  /** Any staff member: their own credentials and what they may do today. */
  async mine(u: AuthUser) {
    await this.gate(u.orgId);
    const rows = await this.prisma.staffCredential.findMany({ where: { orgId: u.orgId, staffId: u.staffId }, orderBy: { enteredAt: "desc" } });
    return { credentials: rows.map((r) => this.view(r)), ...labRestrictions(rows, { orgId: u.orgId, staffId: u.staffId, on: today() }) };
  }
  async alerts(u: AuthUser) {
    await this.gate(u.orgId);
    return this.prisma.staffCredentialAlert.findMany({ where: { orgId: u.orgId }, orderBy: { createdAt: "desc" }, take: 200 });
  }

  // ------------------------------------------------------------------ daily reminders
  /** Raises each reminder (90/60/30/14/7/0 days, then expired) once per credential and expiry date, for organisations with the register on. */
  async runDaily(on = today(), scope: { orgIds?: string[] } = {}) {
    const out = { organisations: 0, alerts: 0 };
    const orgIds = scope.orgIds ?? (await this.prisma.staffCredential.findMany({ where: { status: "VERIFIED" }, distinct: ["orgId"], select: { orgId: true } })).map((r) => r.orgId);
    for (const orgId of orgIds) {
      try {
        if (!(await this.enabled(orgId))) continue;
        out.organisations += 1;
        const rows = await this.prisma.staffCredential.findMany({ where: { orgId, status: "VERIFIED" } });
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (const a of credentialExpiry.expiryAlerts(rows.map(toEngine), orgId, on, LAB_REMINDER_DAYS)) {
          const row = byId.get(a.credentialId)!;
          const raised = await this.prisma.$transaction(async (tx) => {
            const r = await tx.staffCredentialAlert.createMany({ data: [{ orgId, credentialId: a.credentialId, staffId: a.staffRef, threshold: a.threshold, level: a.level, expiresOn: a.expiresOn, dedupeKey: a.dedupeKey }], skipDuplicates: true });
            if (r.count === 0) return false;
            await this.emit(tx, row, a.level === "EXPIRED" ? "EXPIRED" : "EXPIRING", null, `evt_labcred_${a.dedupeKey.replace(/[^A-Za-z0-9_-]/g, "_")}`);
            return true;
          });
          if (!raised) continue;
          out.alerts += 1;
          try { // informational: the holder and the lab's directors; never names or licence numbers
            const params = { days: Math.max(0, a.daysLeft), expiresOn: a.expiresOn };
            const template = a.level === "EXPIRED" ? "CREDENTIAL_EXPIRED" : "CREDENTIAL_EXPIRING";
            await this.push?.send({ orgId, staffId: a.staffRef, templateId: template, params, data: { credentialId: a.credentialId } });
            await this.push?.notifyRoles(orgId, ["LAB_DIRECTOR", "OWNER"], template, params, { credentialId: a.credentialId });
          } catch (e) { this.log.warn(`credential reminder push skipped: ${(e as Error).message}`); }
        }
      } catch (e) { this.log.warn(`credential reminders ${orgId}: ${(e as Error).message}`); }
    }
    return out;
  }

  // ------------------------------------------------------------------ OB-28 event
  private async emit(tx: Db, row: CredentialRow & { enteredBy?: string }, status: "VERIFIED" | "EXPIRING" | "EXPIRED" | "REVOKED" | "REJECTED", actorId: string | null, eventId: string) {
    if (!(await this.flagOn(CREDENTIAL_EVENTS_FLAG, row.orgId, tx))) return;
    await this.outbox.enqueue({
      orgId: row.orgId, type: PROVIDER_CREDENTIAL_STATUS_CHANGED, aggregateType: "ProviderCredential", aggregateId: row.id, eventId,
      data: {
        evidenceId: row.id, subjectType: "PROFESSIONAL", subjectRef: row.staffId, orgRef: row.orgId, product: "LAB", credentialKind: eventKind(row.kind), status,
        ...(row.expiresOn ? { validUntil: row.expiresOn } : {}), verificationSource: "HUMAN", at: new Date().toISOString(), eventVersion: 1,
        correlationId: `labcred:${row.id}`, actor: actorId ? { type: "PRODUCT", ref: actorId } : { type: "SYSTEM", ref: SYSTEM },
      },
    }, tx);
  }

  /** The register row as shown to admins (the licence number is staff data, never sent out of the Lab). */
  private view(r: CredentialRow & { enteredBy?: string; decisionReason?: string | null }) {
    return { id: r.id, staffId: r.staffId, kind: r.kind, issuer: r.issuer, number: r.number, scope: r.scope, issuedOn: r.issuedOn, expiresOn: r.expiresOn, status: r.status, effectiveStatus: credentialExpiry.effectiveStatus(toEngine(r), today()), enteredBy: r.enteredBy ?? null, verifiedBy: r.verifiedBy, decisionReason: r.decisionReason ?? null };
  }
}
