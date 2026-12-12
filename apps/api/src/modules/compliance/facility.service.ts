import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { FacilityState } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import type { Db } from "../../common/db";
import { OutboxService } from "../../outbox/outbox.service";
import { PrismaService } from "../../prisma/prisma.service";
import { buildFacilityRecord } from "./facility-record";
import { BLOCKING_STATES, accreditationDisplay, effectiveFacilityState, facilityBadge, nextFacilityState, type FacilityAction } from "./facility-state";

export interface FacilityDetails { labId?: string | null; licenceAuthority?: string; licenceNo?: string; licenceIssuedAt?: string; licenceExpiresAt?: string; directorName?: string; directorLicenceNo?: string; directorLicenceExpiresAt?: string; licenceEvidenceRef?: string }
const d = (s?: string | null) => (s ? new Date(s) : undefined);

/** L-P0-2 (ADR-087): facility verification. The lab states and submits; two DIFFERENT platform reviewers decide through the signed integration API. Nothing here ever self-approves. */
@Injectable()
export class FacilityService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(OutboxService) private readonly outbox: OutboxService) {}

  /**
   * Tells Kiorly the current verification state of every branch of the organisation (contracts 1.18.0, POST /lab/facility-records), through the outbox in the same
   * transaction as the decision so it is retried until delivered. A revocation that never arrived would leave a stale accreditation badge, which is why it is not best effort.
   * The decision itself stays in this product (maker-checker, ADR-087); Kiorly only mirrors the outcome.
   */
  async publishToKiorly(db: Db, orgId: string, now = new Date()): Promise<number> {
    const [labs, vers, accs] = await Promise.all([
      db.lab.findMany({ where: { orgId }, orderBy: { createdAt: "asc" } }),
      db.facilityVerification.findMany({ where: { orgId } }),
      db.facilityAccreditation.findMany({ where: { orgId } }),
    ]);
    const orgVer = vers.find((v) => v.labId === null) ?? null;
    for (const lab of labs) {
      const ver = vers.find((v) => v.labId === lab.id) ?? orgVer;
      const body = buildFacilityRecord(lab, ver, accs, now);
      await this.outbox.enqueue({ orgId, type: "LabFacilityRecordUpdated", aggregateType: "LabFacility", aggregateId: lab.id, data: body as unknown as Record<string, unknown>, eventId: `evt_facility_${lab.id}_${now.getTime()}_${randomUUID().slice(0, 8)}` }, db);
    }
    return labs.length;
  }


  private async event(db: Db, orgId: string, verificationId: string, from: FacilityState, to: FacilityState, actorKind: string, actorRef: string, note?: string) {
    await db.facilityVerificationEvent.create({ data: { orgId, verificationId, fromState: from, toState: to, actorKind, actorRef, note: note?.slice(0, 500) } });
  }

  private view(v: { id: string; labId: string | null; state: FacilityState; licenceAuthority: string | null; licenceNo: string | null; licenceExpiresAt: Date | null; validUntil: Date | null; decidedAt: Date | null; decisionNote: string | null; submittedAt: Date | null; directorName: string | null; directorLicenceNo: string | null; directorLicenceExpiresAt: Date | null; licenceEvidenceRef: string | null }, now = new Date()) {
    const eff = effectiveFacilityState(v, now);
    return { id: v.id, labId: v.labId, storedState: v.state, state: eff, badge: facilityBadge(eff), licenceAuthority: v.licenceAuthority, licenceNo: v.licenceNo, licenceExpiresAt: v.licenceExpiresAt, directorName: v.directorName, directorLicenceNo: v.directorLicenceNo, directorLicenceExpiresAt: v.directorLicenceExpiresAt, evidenceRecorded: Boolean(v.licenceEvidenceRef), validUntil: v.validUntil, submittedAt: v.submittedAt, decidedAt: v.decidedAt, decisionNote: eff === "VERIFIED" ? null : v.decisionNote, label: eff === "VERIFIED" ? "Verified by the platform (licence and evidence checked by two reviewers)" : "Not verified" };
  }

  async get(orgId: string, now = new Date()) {
    const rows = await this.prisma.facilityVerification.findMany({ where: { orgId }, include: { accreditations: true }, orderBy: { createdAt: "asc" } });
    return rows.map((r) => ({ ...this.view(r, now), accreditations: r.accreditations.map((a) => ({ id: a.id, scope: a.scope, labId: a.labId, body: a.body, standard: a.standard, certificateNo: a.certificateNo, testCodes: a.testCodes, expiresAt: a.expiresAt, display: accreditationDisplay(a, now), claimedByLab: a.status === "CLAIMED" })) }));
  }

  /** The state the platform and the marketplace see for the organisation (the org-level record, falling back to none). */
  async orgState(orgId: string, now = new Date()): Promise<{ exists: boolean; state: FacilityState | null; blocking: boolean }> {
    const v = await this.prisma.facilityVerification.findFirst({ where: { orgId, labId: null } });
    if (!v) return { exists: false, state: null, blocking: false };
    const eff = effectiveFacilityState(v, now);
    return { exists: true, state: eff, blocking: BLOCKING_STATES.includes(eff) };
  }

  async upsert(u: AuthUser, b: FacilityDetails) {
    const labId = b.labId ?? null;
    if (labId && !(await this.prisma.lab.findFirst({ where: { id: labId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "LAB_NOT_FOUND" });
    const cur = await this.prisma.facilityVerification.findFirst({ where: { orgId: u.orgId, labId } });
    const data = { licenceAuthority: b.licenceAuthority, licenceNo: b.licenceNo, licenceIssuedAt: d(b.licenceIssuedAt), licenceExpiresAt: d(b.licenceExpiresAt), directorName: b.directorName, directorLicenceNo: b.directorLicenceNo, directorLicenceExpiresAt: d(b.directorLicenceExpiresAt), licenceEvidenceRef: b.licenceEvidenceRef };
    if (cur && !["PENDING", "REJECTED", "EXPIRED"].includes(cur.state)) throw new ConflictException({ code: "EVIDENCE_LOCKED", state: cur.state, message: "a record under review, verified or suspended cannot be edited; renew after expiry or ask the platform" });
    const row = cur ? await this.prisma.facilityVerification.update({ where: { id: cur.id }, data }) : await this.prisma.facilityVerification.create({ data: { orgId: u.orgId, labId, ...data } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "facility.upsert", entityType: "FacilityVerification", entityId: row.id, meta: { labId } });
    return this.view(row);
  }

  async submit(u: AuthUser, labId: string | null) {
    const v = await this.prisma.facilityVerification.findFirst({ where: { orgId: u.orgId, labId } });
    if (!v) throw new NotFoundException({ code: "FACILITY_RECORD_NOT_FOUND" });
    const to = nextFacilityState(v.state, "SUBMIT");
    if (!to) throw new ConflictException({ code: "ILLEGAL_FACILITY_TRANSITION", from: v.state });
    const missing = (["licenceAuthority", "licenceNo", "licenceExpiresAt", "licenceEvidenceRef", "directorName", "directorLicenceNo"] as const).filter((k) => !v[k]);
    if (missing.length) throw new BadRequestException({ code: "FACILITY_EVIDENCE_INCOMPLETE", missing });
    if (v.licenceExpiresAt! < new Date()) throw new BadRequestException({ code: "LICENCE_ALREADY_EXPIRED" });
    await this.prisma.$transaction(async (tx) => {
      await tx.facilityVerification.update({ where: { id: v.id }, data: { state: to, submittedBy: u.staffId, submittedAt: new Date(), reviewerRef: null, approverRef: null, decidedAt: null } });
      await this.event(tx, u.orgId, v.id, v.state, to, "STAFF", u.staffId);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "facility.submit", entityType: "FacilityVerification", entityId: v.id }, tx);
    });
    return this.view((await this.prisma.facilityVerification.findUniqueOrThrow({ where: { id: v.id } })));
  }

  async addAccreditation(u: AuthUser, b: { scope: "FACILITY" | "BRANCH" | "TEST_SCOPE"; labId?: string; body: string; standard: string; certificateNo: string; testCodes?: string[]; issuedAt?: string; expiresAt: string; evidenceRef?: string }) {
    if (b.scope === "BRANCH" && !b.labId) throw new BadRequestException({ code: "BRANCH_REQUIRED" });
    if (b.scope === "TEST_SCOPE" && !b.testCodes?.length) throw new BadRequestException({ code: "TEST_SCOPE_REQUIRED" });
    if (b.labId && !(await this.prisma.lab.findFirst({ where: { id: b.labId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "LAB_NOT_FOUND" });
    let v = await this.prisma.facilityVerification.findFirst({ where: { orgId: u.orgId, labId: null } });
    v ??= await this.prisma.facilityVerification.create({ data: { orgId: u.orgId } });
    const a = await this.prisma.facilityAccreditation.create({ data: { orgId: u.orgId, verificationId: v.id, scope: b.scope, labId: b.labId ?? null, body: b.body, standard: b.standard, certificateNo: b.certificateNo, testCodes: [...new Set((b.testCodes ?? []).map((c) => c.toUpperCase()))], issuedAt: d(b.issuedAt), expiresAt: new Date(b.expiresAt), evidenceRef: b.evidenceRef, createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "facility.accreditation_claimed", entityType: "FacilityAccreditation", entityId: a.id, meta: { scope: b.scope } });
    return { ...a, display: accreditationDisplay(a) };
  }

  /** Platform decision (HMAC integration route). APPROVE needs two different reviewer references and complete evidence; the database re-checks. */
  async decide(orgId: string, b: { labId?: string | null; action: "APPROVE" | "REJECT" | "SUSPEND" | "REINSTATE" | "REVOKE"; reviewerRef: string; approverRef?: string; note?: string; validUntil?: string }) {
    const v = await this.prisma.facilityVerification.findFirst({ where: { orgId, labId: b.labId ?? null } });
    if (!v) throw new NotFoundException({ code: "FACILITY_RECORD_NOT_FOUND" });
    const to = nextFacilityState(v.state, b.action as FacilityAction);
    if (!to) throw new ConflictException({ code: "ILLEGAL_FACILITY_TRANSITION", from: v.state, action: b.action });
    if (b.action === "APPROVE") {
      if (!b.approverRef || b.approverRef === b.reviewerRef) throw new ForbiddenException({ code: "TWO_REVIEWERS_REQUIRED", message: "approval needs two different reviewers" });
      if (v.submittedBy && (b.reviewerRef === v.submittedBy || b.approverRef === v.submittedBy)) throw new ForbiddenException({ code: "SUBMITTER_CANNOT_REVIEW" });
      if (!v.licenceEvidenceRef || !v.licenceNo || !v.licenceAuthority || !v.licenceExpiresAt) throw new BadRequestException({ code: "FACILITY_EVIDENCE_INCOMPLETE" });
      if (v.licenceExpiresAt < new Date()) throw new BadRequestException({ code: "LICENCE_ALREADY_EXPIRED" });
    }
    if ((b.action === "REJECT" || b.action === "SUSPEND" || b.action === "REVOKE" || b.action === "REINSTATE") && !(b.note?.trim().length ?? 0)) throw new BadRequestException({ code: "NOTE_REQUIRED" });
    const validUntil = b.action === "APPROVE" ? (b.validUntil ? new Date(b.validUntil) : new Date(Math.min(v.licenceExpiresAt!.getTime(), Date.now() + 365 * 86_400_000))) : undefined;
    if (validUntil && validUntil.getTime() > v.licenceExpiresAt!.getTime()) throw new BadRequestException({ code: "VALID_UNTIL_AFTER_LICENCE" });
    await this.prisma.$transaction(async (tx) => {
      await tx.facilityVerification.update({ where: { id: v.id }, data: { state: to, decidedAt: new Date(), decisionNote: b.note?.slice(0, 500), ...(b.action === "APPROVE" ? { reviewerRef: b.reviewerRef, approverRef: b.approverRef, validUntil } : {}) } });
      await this.event(tx, orgId, v.id, v.state, to, "PLATFORM", b.reviewerRef, b.note);
      await this.audit.record({ orgId, actorId: null, action: `facility.${b.action.toLowerCase()}`, entityType: "FacilityVerification", entityId: v.id, meta: { from: v.state, to, reviewerRef: b.reviewerRef } }, tx);
      await this.publishToKiorly(tx, orgId);
    });
    return this.view(await this.prisma.facilityVerification.findUniqueOrThrow({ where: { id: v.id } }));
  }

  async decideAccreditation(orgId: string, b: { accreditationId: string; action: "VERIFY" | "REJECT"; reviewerRef: string; evidenceRef?: string }) {
    const a = await this.prisma.facilityAccreditation.findFirst({ where: { id: b.accreditationId, orgId } });
    if (!a) throw new NotFoundException({ code: "ACCREDITATION_NOT_FOUND" });
    if (b.action === "VERIFY" && !(b.evidenceRef ?? a.evidenceRef)) throw new BadRequestException({ code: "EVIDENCE_REQUIRED" });
    if (b.action === "VERIFY" && a.expiresAt < new Date()) throw new BadRequestException({ code: "CERTIFICATE_EXPIRED" });
    const out = await this.prisma.facilityAccreditation.update({ where: { id: a.id }, data: b.action === "VERIFY" ? { status: "EVIDENCE_VERIFIED", evidenceRef: b.evidenceRef ?? a.evidenceRef, verifiedByRef: b.reviewerRef, verifiedAt: new Date() } : { status: "REJECTED", verifiedByRef: b.reviewerRef, verifiedAt: new Date() } });
    await this.audit.record({ orgId, actorId: null, action: `facility.accreditation_${b.action.toLowerCase()}`, entityType: "FacilityAccreditation", entityId: a.id, meta: { reviewerRef: b.reviewerRef } });
    await this.publishToKiorly(this.prisma, orgId);
    return { ...out, display: accreditationDisplay(out) };
  }

  /** Persists expiry (VERIFIED -> EXPIRED) so the stored state matches what is shown. Also called lazily by the status routes. */
  async sweepExpiry(orgId?: string, now = new Date()): Promise<number> {
    const rows = await this.prisma.facilityVerification.findMany({ where: { ...(orgId ? { orgId } : {}), state: "VERIFIED" } });
    let n = 0;
    for (const v of rows) {
      if (effectiveFacilityState(v, now) !== "EXPIRED") continue;
      await this.prisma.$transaction(async (tx) => {
        await tx.facilityVerification.update({ where: { id: v.id }, data: { state: "EXPIRED", decidedAt: now, decisionNote: "licence or approval period ended" } });
        await this.event(tx, v.orgId, v.id, "VERIFIED", "EXPIRED", "SYSTEM", "expiry-sweep");
        await this.audit.record({ orgId: v.orgId, actorId: null, action: "facility.expired", entityType: "FacilityVerification", entityId: v.id }, tx);
        await this.publishToKiorly(tx, v.orgId, now);
      });
      n++;
    }
    return n;
  }

  events(orgId: string, verificationId: string) { return this.prisma.facilityVerificationEvent.findMany({ where: { orgId, verificationId }, orderBy: { at: "asc" } }); }
}
