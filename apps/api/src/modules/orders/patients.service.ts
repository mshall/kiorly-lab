import type { Prisma } from "../../generated/prisma/client";
import { BadRequestException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import type { Sex } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import type { Db } from "../../common/db";
import { hashNationalId } from "../../common/identity";
import { nextSequence, pad } from "../../common/db";
import { assessRegistration, type RegistrationInput } from "./registration";
import { page } from "../../common/pagination";
import { PrismaService } from "../../prisma/prisma.service";
import { PatientIdentityService, nidApplies, validateNationalIdOrThrow } from "./patient-identity";
import { MarketplaceAcquisitionEvaluateService } from "../registry/marketplace-acquisition-evaluate.service";

export interface PatientInput {
  fullName: string;
  dateOfBirth?: string;
  sex?: Sex;
  phone?: string;
  nationalId?: string;
  externalId?: string;
  preferredLocale?: string;
  email?: string;
  address?: string;
  city?: string;
  nationality?: string;
  bloodGroup?: string;
  notes?: string;
  conditions?: string[];
  registration?: RegistrationInput;
}

/** The stored form of a temporary, dependent or international registration; refuses an incomplete one. */
function registrationData(p: PatientInput) {
  if (!p.registration) return {};
  const a = assessRegistration("lab", { name: p.fullName, dob: p.dateOfBirth, sex: p.sex }, p.registration);
  if (!a.ok) throw new UnprocessableEntityException({ code: "REGISTRATION_INCOMPLETE", message: "this registration type is missing details", missing: a.missing });
  return { registration: a.registration as unknown as Prisma.InputJsonValue };
}

@Injectable()
export class PatientsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PatientIdentityService) private readonly identity: PatientIdentityService,
    @Optional() private readonly marketplaceAcquisition?: MarketplaceAcquisitionEvaluateService,
  ) {}

  /**
   * Finds an existing patient or creates one. Reuse only on external id, national-id hash (no dob/sex conflict) or phone AND the same full name
   * (never phone or name alone, never phone + date of birth alone): see patient-identity.ts. A shared phone that is not the same person creates a
   * new record and audits SHARED_PHONE_NEW_RECORD. A non-Egyptian-format national id is a 400 NATIONAL_ID_INVALID.
   */
  async upsert(db: Db, orgId: string, p: PatientInput, actorId: string | null = null) {
    if (p.dateOfBirth && Number.isNaN(Date.parse(p.dateOfBirth))) throw new BadRequestException({ code: "DOB_INVALID" });
    const dob = p.dateOfBirth ? new Date(p.dateOfBirth) : null;
    const registration = registrationData(p);
    const nid = p.nationalId ? (nidApplies(p.nationality) ? validateNationalIdOrThrow(p.nationalId).nid : p.nationalId.replace(/\s+/g, "")) : null;
    const r = await this.identity.resolveExisting(db, orgId, { externalId: p.externalId, nationalId: nid, phone: p.phone, name: p.fullName, dateOfBirth: p.dateOfBirth, sex: p.sex, nationality: p.nationality });
    if (r.patient) return r.patient;
    const mrn = `MRN-${pad(await nextSequence(db, orgId, "mrn"), 6)}`;
    const row = await db.patientRef.create({
      data: {
        orgId, mrn, fullName: p.fullName, dateOfBirth: dob, sex: p.sex ?? "UNKNOWN", phone: p.phone, externalId: p.externalId,
        email: p.email, address: p.address, city: p.city, nationality: p.nationality, bloodGroup: p.bloodGroup, notes: p.notes, conditions: p.conditions ?? [], ...registration,
        nationalIdHash: nid ? hashNationalId(nid) : null, nationalIdLast4: nid ? nid.slice(-4) : null,
        preferredLocale: p.preferredLocale ?? "ar",
      },
    });
    await this.identity.auditSharedPhone(db, orgId, actorId, row.id, r.sharedPhoneWith, "registration");
    return row;
  }

  /**
   * Staff decision to create a NEW patient after reviewing the candidates (Kiorex Passport scan): no reuse is attempted, so the person the staff member chose to create is the person created.
   * Carries the per-provider pseudonym. The phone-shared audit row is still written.
   */
  async createNew(u: AuthUser, p: PatientInput, passportRef: string) {
    if (p.dateOfBirth && Number.isNaN(Date.parse(p.dateOfBirth))) throw new BadRequestException({ code: "DOB_INVALID" });
    const registration = registrationData(p);
    const nid = p.nationalId ? (nidApplies(p.nationality) ? validateNationalIdOrThrow(p.nationalId).nid : p.nationalId.replace(/\s+/g, "")) : null;
    const r = await this.identity.resolveExisting(this.prisma, u.orgId, { externalId: p.externalId, nationalId: nid, phone: p.phone, name: p.fullName, dateOfBirth: p.dateOfBirth, sex: p.sex, nationality: p.nationality });
    const row = await this.prisma.$transaction(async (tx) => {
      const mrn = `MRN-${pad(await nextSequence(tx, u.orgId, "mrn"), 6)}`;
      const created = await tx.patientRef.create({
        data: {
          orgId: u.orgId, mrn, fullName: p.fullName, dateOfBirth: p.dateOfBirth ? new Date(p.dateOfBirth) : null, sex: p.sex ?? "UNKNOWN", phone: p.phone, externalId: p.externalId,
          email: p.email, address: p.address, city: p.city, nationality: p.nationality, bloodGroup: p.bloodGroup, notes: p.notes, conditions: p.conditions ?? [], ...registration,
          nationalIdHash: nid ? hashNationalId(nid) : null, nationalIdLast4: nid ? nid.slice(-4) : null, preferredLocale: p.preferredLocale ?? "ar", kiorexPassportRef: passportRef,
        },
      });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "patient.passport_create", entityType: "PatientRef", entityId: created.id, meta: { via: "passport", reusableExisting: !!r.patient } }, tx);
      return created;
    });
    await this.identity.auditSharedPhone(this.prisma, u.orgId, u.staffId, row.id, r.sharedPhoneWith, "passport");
    return this.strip(row);
  }

  async create(u: AuthUser, p: PatientInput) {
    const row = await this.upsert(this.prisma, u.orgId, p, u.staffId);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "patient.upsert", entityType: "PatientRef", entityId: row.id });
    // ADR-110 evaluate-only after local registration (flag OFF → no-op; never sends).
    this.marketplaceAcquisition?.afterLocalRegistration({
      orgId: u.orgId,
      patientId: row.id,
      market: "EG",
      // Desk-entered phone is not ownership proof (Passport OTP / verified contact only).
      phoneVerified: false,
    });
    return this.strip(row);
  }

  async list(u: AuthUser, q: { search?: string; limit?: string; offset?: string }) {
    const rows = await this.prisma.patientRef.findMany({
      where: { orgId: u.orgId, mergedIntoId: null, ...(q.search ? { OR: [{ fullName: { contains: q.search, mode: "insensitive" } }, { phone: { contains: q.search } }, { nationalIdLast4: q.search }, { mrn: { contains: q.search, mode: "insensitive" } }, { email: { contains: q.search, mode: "insensitive" } }, { nationalIdHash: hashNationalId(q.search) }] } : {}) },
      orderBy: { createdAt: "desc" }, ...page(q),
    });
    return rows.map((r) => this.strip(r));
  }

  async get(u: AuthUser, id: string) {
    const r = await this.prisma.patientRef.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "PATIENT_NOT_FOUND" });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "patient.view", entityType: "PatientRef", entityId: id });
    return this.strip(r);
  }

  /** Never return the national id hash. */
  private strip<T extends { nationalIdHash?: string | null }>(r: T): Omit<T, "nationalIdHash"> {
    const { nationalIdHash: _h, ...rest } = r;
    void _h;
    return rest;
  }
}
