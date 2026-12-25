import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { kiorlyPeerBase } from "../../common/kiorly-peer";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { open } from "../../common/secret-box";
import { PrismaService } from "../../prisma/prisma.service";
import { PASSPORT_SYSTEM, PatientIdentityService, type IdentityMatchResponse } from "./patient-identity";
import { PatientsService, type PatientInput } from "./patients.service";
import {
  MockMarketplacePassportClient, PASSPORT_REQUEST_FIELDS, PassportClientError, RealMarketplacePassportClient, passportMode,
  type MarketplacePassportClient, type PassportConn, type PassportFields, type PassportResult,
} from "./kiorly-passport.client";

export const PASSPORT_REF_RE = /^kxpr_[A-Za-z0-9_-]{8,64}$/;

/** The staff-facing meaning of a Kiorly refusal. Closed codes only: nothing from the token or the person is ever echoed. */
const REFUSAL: Record<string, [number, string]> = {
  PASSPORT_TOKEN_INVALID: [400, "PASSPORT_TOKEN_INVALID"], PASSPORT_TOKEN_EXPIRED: [410, "PASSPORT_TOKEN_EXPIRED"], PASSPORT_TOKEN_REPLAYED: [409, "PASSPORT_TOKEN_REPLAYED"],
  PASSPORT_TOKEN_REVOKED: [403, "PASSPORT_TOKEN_REVOKED"], PASSPORT_WRONG_SCOPE: [403, "PASSPORT_WRONG_SCOPE"], PASSPORT_WRONG_PURPOSE: [403, "PASSPORT_WRONG_PURPOSE"],
  PASSPORT_GRANT_REQUIRED: [403, "PASSPORT_GRANT_REQUIRED"], PASSPORT_SUBJECT_UNAVAILABLE: [403, "PASSPORT_SUBJECT_UNAVAILABLE"], PASSPORT_APPROVAL_NOT_FOUND: [404, "PASSPORT_APPROVAL_NOT_FOUND"],
  FEATURE_DISABLED: [409, "PASSPORT_DISABLED"], HEALTH_PASSPORT_KEYS_NOT_CONFIGURED: [503, "PASSPORT_NOT_AVAILABLE"], PARTNER_RATE_LIMITED: [429, "PASSPORT_RATE_LIMITED"],
  PASSPORT_UNREACHABLE: [503, "PASSPORT_UNREACHABLE"], PASSPORT_NOT_CONNECTED: [503, "PASSPORT_NOT_CONNECTED"],
};
export const mapPassportError = (e: unknown): never => {
  if (e instanceof PassportClientError) { const [status, code] = REFUSAL[e.code] ?? [e.status >= 500 ? 502 : 400, "PASSPORT_REFUSED"]; throw new HttpException({ statusCode: status, code, message: "The Kiorly Passport request was refused" }, status); }
  throw e;
};

export type PassportDraft = { fullName: string; nameAr?: string; nameEn?: string; phone?: string; dateOfBirth?: string; sex?: "F" | "M"; nationalIdLast4?: string };

/** Granted fields -> a prefilled draft for the registration form. Only what was granted; nothing is guessed (no age -> birth date, no full national id). */
export function draftFromFields(f: PassportFields): PassportDraft | null {
  const nameAr = f.name?.ar?.trim() || undefined, nameEn = f.name?.en?.trim() || undefined;
  const fullName = nameAr ?? nameEn;
  if (!fullName) return null;
  const sex = f.sex?.toUpperCase();
  return { fullName, ...(nameAr ? { nameAr } : {}), ...(nameEn ? { nameEn } : {}), ...(f.phone ? { phone: f.phone } : {}), ...(f.dob ? { dateOfBirth: f.dob } : {}), ...(sex === "FEMALE" || sex === "F" ? { sex: "F" as const } : sex === "MALE" || sex === "M" ? { sex: "M" as const } : {}), ...(f.nationalIdLast4 ? { nationalIdLast4: f.nationalIdLast4 } : {}) };
}

export const PASSPORT_CLIENT = Symbol("PASSPORT_CLIENT");
export const passportClientFactory = (): MarketplacePassportClient => (passportMode() === "real" ? new RealMarketplacePassportClient() : new MockMarketplacePassportClient());

@Injectable()
export class PassportScanService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(PASSPORT_CLIENT) private readonly client: MarketplacePassportClient,
    @Inject(PatientIdentityService) private readonly identity: PatientIdentityService, @Inject(PatientsService) private readonly patients: PatientsService,
  ) {}

  private rec(u: AuthUser, action: string, entityId: string, meta: Record<string, unknown>) { return this.audit.record({ orgId: u.orgId, actorId: u.staffId, action, entityType: "PatientRef", entityId, meta: meta as never }); }

  /** This tenant's Kiorly integration client (the same credentials that sign the outbox). Mock mode needs none. */
  private async conn(orgId: string): Promise<PassportConn | null> {
    if (passportMode() === "mock") return null;
    const c = await this.prisma.integrationClient.findFirst({ where: { orgId, source: "KIORLY_BOOKING", active: true }, orderBy: { createdAt: "asc" } });
    if (!c?.webhookSecretEnc) return null;
    const baseUrl = kiorlyPeerBase("passport", c.kiorlyBaseUrl); // W484: null in production with no host configured: PASSPORT_NOT_CONNECTED, never a loopback call
    if (!baseUrl) return null;
    return { baseUrl, clientKey: c.key, clientSecret: open(c.webhookSecretEnc) };
  }

  private async providerName(orgId: string): Promise<string | undefined> {
    const t = await this.prisma.tenant.findUnique({ where: { id: orgId }, select: { name: true } }).catch(() => null);
    return (t as { name?: string } | null)?.name?.slice(0, 80);
  }

  /** Candidates (ranked, masked, with reasons) for the granted fields. A patient already linked to this ref comes first as VERIFIED_EXISTING. */
  async matchFields(orgId: string, ref: string, f: PassportFields): Promise<{ match: IdentityMatchResponse; linkedPatientId: string | null }> {
    const match = await this.identity.evaluate(orgId, {
      passportRef: ref, nameAr: f.name?.ar ?? null, nameEn: f.name?.en ?? null, phone: f.phone ?? null, dateOfBirth: f.dob ?? null,
      sex: f.sex?.toUpperCase().startsWith("F") ? "F" : f.sex?.toUpperCase().startsWith("M") ? "M" : null,
    });
    const linked = await this.prisma.patientRef.findFirst({ where: { orgId, kiorlyPassportRef: ref, active: true, mergedIntoId: null }, select: { id: true } });
    return { match, linkedPatientId: linked?.id ?? null };
  }

  private async present(u: AuthUser, r: PassportResult) {
    if (r.kind === "PENDING") return { status: "PENDING_PATIENT_APPROVAL" as const, approvalId: r.approvalId, pollAfterSeconds: r.pollAfterSeconds, expiresAt: r.expiresAt ?? null };
    if (r.kind !== "GRANTED") { await this.rec(u, "passport.scan_outcome", "scan", { outcome: r.kind }); return { status: r.kind }; }
    const { match, linkedPatientId } = await this.matchFields(u.orgId, r.kiorlyPatientRef, r.fields);
    await this.rec(u, "passport.scan_outcome", "scan", { outcome: "GRANTED", fields: r.grantedFields, candidates: match.candidates.length, linked: !!linkedPatientId });
    return {
      status: "GRANTED" as const, kiorlyPatientRef: r.kiorlyPatientRef, subjectKind: r.subjectKind, contactIsGuardian: r.contactIsGuardian,
      grantedFields: r.grantedFields, notGrantedFields: r.notGrantedFields, fields: r.fields, draft: draftFromFields(r.fields), linkedPatientId, match,
    };
  }

  async redeem(u: AuthUser, token: string, requestedFields?: string[]) {
    const fields = (requestedFields?.length ? requestedFields : [...PASSPORT_REQUEST_FIELDS]).filter((f) => (PASSPORT_REQUEST_FIELDS as readonly string[]).includes(f));
    let r: PassportResult;
    try { r = await this.client.redeem(u.orgId, await this.conn(u.orgId), { token, requestedFields: fields, providerName: await this.providerName(u.orgId) }); }
    catch (e) { await this.rec(u, "passport.scan_refused", "scan", { code: e instanceof PassportClientError ? e.code : "ERROR" }); return mapPassportError(e); }
    return this.present(u, r);
  }

  async approval(u: AuthUser, id: string) {
    let r: PassportResult;
    try { r = await this.client.approval(u.orgId, await this.conn(u.orgId), id); }
    catch (e) { return mapPassportError(e); }
    return this.present(u, r);
  }

  /** Staff decision after reviewing the candidates: LINK a patient or CREATE a new one. Never automatic, never a merge. */
  async confirm(u: AuthUser, d: { action: "LINK" | "CREATE"; kiorlyPatientRef: string; patientId?: string; draft?: PatientInput }) {
    if (!PASSPORT_REF_RE.test(d.kiorlyPatientRef)) throw new BadRequestException({ code: "PASSPORT_REF_INVALID", message: "kiorlyPatientRef is not valid" });
    const taken = await this.prisma.patientRef.findFirst({ where: { orgId: u.orgId, kiorlyPassportRef: d.kiorlyPatientRef }, select: { id: true } });
    if (d.action === "LINK") {
      if (!d.patientId) throw new BadRequestException({ code: "PATIENT_REQUIRED", message: "patientId is required to link" });
      const p = await this.prisma.patientRef.findFirst({ where: { id: d.patientId, orgId: u.orgId, active: true, mergedIntoId: null } });
      if (!p) throw new NotFoundException({ code: "PATIENT_NOT_FOUND" });
      if (taken && taken.id !== p.id) throw new ConflictException({ code: "PASSPORT_REF_ALREADY_LINKED", message: "This Kiorly marketplace patient is already linked to another patient", patientId: taken.id });
      if (p.kiorlyPassportRef && p.kiorlyPassportRef !== d.kiorlyPatientRef) throw new ConflictException({ code: "PATIENT_LINKED_TO_OTHER_PASSPORT", message: "This patient is already linked to a different Kiorly marketplace patient" });
      if (!p.kiorlyPassportRef) { await this.prisma.patientRef.update({ where: { id: p.id }, data: { kiorlyPassportRef: d.kiorlyPatientRef } }); await this.rec(u, "patient.passport_link", p.id, { via: "passport" }); }
      return { action: "LINK", patientId: p.id, mrn: p.mrn, alreadyLinked: !!p.kiorlyPassportRef };
    }
    if (taken) throw new ConflictException({ code: "PASSPORT_REF_ALREADY_LINKED", message: "This Kiorly marketplace patient is already registered here: open the existing record", patientId: taken.id });
    if (!d.draft?.fullName) throw new BadRequestException({ code: "DRAFT_REQUIRED", message: "A name is required to create a patient" });
    const created = await this.patients.createNew(u, d.draft, d.kiorlyPatientRef);
    return { action: "CREATE", patientId: created.id, mrn: created.mrn };
  }
}
export { PASSPORT_SYSTEM };
