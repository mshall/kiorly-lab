import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import {
  DEFAULT_ONBOARDING_POLICIES, assessCompleteness, decodeEgyptianNationalId, getCountryAdapter, hasArabicLetters, hasSufficientInfo, maskName, maskPhone,
  matchRecords, normalizeArabicName, normalizePhone, rankCandidates, tokenizeName, transliterationKeys,
  type MatchOutcome, type MatchReason, type PatientRecord, type RequirementField,
} from "@kiorex/patient-identity";
import type { PatientRef, Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import type { Db } from "../../common/db";
import { hashNationalId } from "../../common/identity";
import { PrismaService } from "../../prisma/prisma.service";

/**
 * Patient identity (@kiorex/patient-identity 0.1.0). PatientRef is the per-organisation registry; this file is the only place that decides whether an
 * inbound person (walk-in, eRx / referral order, booking) may be attached to an EXISTING PatientRef.
 *
 * Reuse rule (never weaker):
 *   1. externalId equality                                              -> reuse
 *   2. national-id hash equality and no date-of-birth / sex conflict    -> reuse
 *   3. same phone AND the same full name (engine normalisation) and no date-of-birth / sex / national-id conflict -> reuse
 *   otherwise a NEW PatientRef; if the phone matched someone else the audit row SHARED_PHONE_NEW_RECORD is written.
 * A phone-only or name-only coincidence never attaches (households share phones, twins share everything but the given name).
 */

const EGYPTIAN_NATIONALITY = /egypt|مصر|^eg$/i;

/** Egyptian National ID: format and structure only (NOT government verification). Canonical 14 digits, or 400 NATIONAL_ID_INVALID. */
export function validateNationalIdOrThrow(raw: string): { nid: string; birthDate: string | null; sex: "M" | "F" | null } {
  const adapter = getCountryAdapter("EG")!;
  const now = new Date();
  const v = adapter.validateDocument("NATIONAL_ID", raw, { now });
  if (!v.valid || !v.normalized) throw new BadRequestException({ code: "NATIONAL_ID_INVALID", message: "National ID is not a valid Egyptian National ID", reasons: v.errors });
  const d = decodeEgyptianNationalId(v.normalized, { now });
  return { nid: v.normalized, birthDate: d.birthDate, sex: d.sex === "male" ? "M" : d.sex === "female" ? "F" : null };
}

/** A non-Egyptian nationality may carry another document in the same field: only Egyptian (or unstated) nationality is format-checked. */
export const nidApplies = (nationality?: string | null): boolean => !nationality || EGYPTIAN_NATIONALITY.test(nationality);

export interface IdentityQuery {
  externalId?: string | null; passportRef?: string | null; nameAr?: string | null; nameEn?: string | null; nationalId?: string | null; phone?: string | null; name?: string | null; dateOfBirth?: string | null; sex?: string | null; mrn?: string | null; nationality?: string | null;
}

/** External id system of the per-provider Kiorex Passport pseudonym (stored in PatientRef.kiorexPassportRef). */
export const PASSPORT_SYSTEM = "kiorex-passport";
const SENTINEL_NID = "99999999999999"; // century digit 9 can never equal a validated Egyptian National ID: forces "disagree" for a stored hash that differs
const sexOf = (s?: string | null): PatientRecord["sex"] => (s === "M" ? "male" : s === "F" ? "female" : undefined);
const isoDay = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : undefined);

/** Phone forms a stored `phone` may have (it is stored as typed). */
export function phoneVariants(raw?: string | null): string[] {
  if (!raw) return [];
  const r = normalizePhone(raw, "EG");
  if (!r.valid || !r.e164) return [];
  const national = r.e164.slice(3);
  return [...new Set([r.e164, r.e164.slice(1), `0${national}`, `0020${national}`, raw.trim()])];
}

export function queryRecord(q: IdentityQuery, nid?: { nid: string } | null): PatientRecord {
  const name = q.name?.trim();
  const phone = q.phone ? normalizePhone(q.phone, "EG") : null;
  return {
    id: "query",
    ...(name ? (hasArabicLetters(name) ? { nameAr: name } : { nameEn: name }) : {}),
    ...(q.nameAr?.trim() ? { nameAr: q.nameAr.trim() } : {}), ...(q.nameEn?.trim() ? { nameEn: q.nameEn.trim() } : {}),
    ...(phone?.valid && phone.e164 ? { mobileE164: phone.e164 } : {}),
    ...(q.dateOfBirth ? { dob: q.dateOfBirth.slice(0, 10) } : {}),
    ...(sexOf(q.sex) ? { sex: sexOf(q.sex) } : {}),
    ...(nid ? { nationalId: nid.nid, nationalIdCountry: "EG" } : {}),
    ...(q.externalId || q.passportRef ? { externalIds: [...(q.externalId ? [{ system: "kiorex", value: q.externalId }] : []), ...(q.passportRef ? [{ system: PASSPORT_SYSTEM, value: q.passportRef }] : [])] } : {}),
    ...(q.mrn ? { mrn: q.mrn.trim().toUpperCase() } : {}),
  };
}

export function candidateRecord(p: PatientRef, probe?: { nid: string; hash: string }): PatientRecord {
  const phone = p.phone ? normalizePhone(p.phone, "EG") : null;
  return {
    id: p.id,
    ...(p.fullName ? (hasArabicLetters(p.fullName) ? { nameAr: p.fullName } : { nameEn: p.fullName }) : {}),
    ...(phone?.valid && phone.e164 ? { mobileE164: phone.e164 } : {}),
    ...(p.dateOfBirth ? { dob: isoDay(p.dateOfBirth) } : {}),
    ...(sexOf(p.sex) ? { sex: sexOf(p.sex) } : {}),
    // only a hash is stored: equal to the query's hash means equal numbers, otherwise they differ
    ...(p.nationalIdHash ? { nationalId: probe && probe.hash === p.nationalIdHash ? probe.nid : SENTINEL_NID, nationalIdCountry: "EG" } : {}),
    ...(p.externalId || p.kiorexPassportRef ? { externalIds: [...(p.externalId ? [{ system: "kiorex", value: p.externalId }] : []), ...(p.kiorexPassportRef ? [{ system: PASSPORT_SYSTEM, value: p.kiorexPassportRef }] : [])] } : {}),
    ...(p.mrn ? { mrn: p.mrn.toUpperCase() } : {}),
  };
}

/** True when stored and incoming demographics contradict each other (date of birth or sex). Missing data never conflicts. */
export function demographicsConflict(p: Pick<PatientRef, "dateOfBirth" | "sex">, q: IdentityQuery, nidDecoded?: { birthDate: string | null; sex: "M" | "F" | null } | null): boolean {
  const qDob = q.dateOfBirth?.slice(0, 10) ?? nidDecoded?.birthDate ?? undefined;
  const qSex = (q.sex === "M" || q.sex === "F" ? q.sex : undefined) ?? nidDecoded?.sex ?? undefined;
  if (qDob && p.dateOfBirth && isoDay(p.dateOfBirth) !== qDob) return true;
  if (qSex && (p.sex === "M" || p.sex === "F") && p.sex !== qSex) return true;
  return false;
}

/**
 * "Agreeing full name" for reuse is stricter than the ranking score: at least two tokens, same script, every token equal after the engine's
 * normalisation (Arabic letter folding / Latin phonetic keys). A near miss (Omar vs Amr: twins and siblings) is NOT the same name.
 */
export function sameFullName(a?: string | null, b?: string | null): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  const ar = hasArabicLetters(a), br = hasArabicLetters(b);
  if (ar !== br) return false;
  const ta = ar ? tokenizeName(normalizeArabicName(a, { stripPrefixes: true })) : transliterationKeys(a);
  const tb = br ? tokenizeName(normalizeArabicName(b, { stripPrefixes: true })) : transliterationKeys(b);
  return ta.length >= 2 && ta.length === tb.length && ta.every((x, i) => x === tb[i]);
}

export interface ResolveResult { patient: PatientRef | null; reusedBy?: "EXTERNAL_ID" | "NATIONAL_ID" | "PHONE_AND_NAME"; sharedPhoneWith: string[] }

export interface IdentityMatchResponse {
  outcome: MatchOutcome;
  candidates: Array<{ id: string; mrn: string | null; outcome: MatchOutcome; score: number; reasons: MatchReason[]; masked: { name: string | null; phone: string | null; nationalId: string | null }; birthYear: number | null }>;
  completeness: { level: string; blocking: boolean; provisional: boolean; missingRequired: RequirementField[] };
}

@Injectable()
export class PatientIdentityService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  /** Decides whether an inbound person may reuse an existing PatientRef (rule at the top of this file). Org scoped. */
  async resolveExisting(db: Db, orgId: string, q: IdentityQuery): Promise<ResolveResult> {
    const live = { orgId, active: true, mergedIntoId: null } as const;
    if (q.externalId) {
      const byExt = await db.patientRef.findFirst({ where: { ...live, externalId: q.externalId }, orderBy: { createdAt: "asc" } });
      if (byExt) return { patient: byExt, reusedBy: "EXTERNAL_ID", sharedPhoneWith: [] };
    }
    const nidInfo = q.nationalId && nidApplies(q.nationality) ? validateNationalIdOrThrow(q.nationalId) : null;
    const nidHash = q.nationalId ? hashNationalId(nidInfo?.nid ?? q.nationalId) : null;
    if (nidHash) {
      const rows = await db.patientRef.findMany({ where: { ...live, nationalIdHash: nidHash }, orderBy: { createdAt: "asc" }, take: 5 });
      const ok = rows.find((r) => !demographicsConflict(r, q, nidInfo));
      if (ok) return { patient: ok, reusedBy: "NATIONAL_ID", sharedPhoneWith: [] };
    }
    const variants = phoneVariants(q.phone);
    if (!variants.length) return { patient: null, sharedPhoneWith: [] };
    const samePhone = await db.patientRef.findMany({ where: { ...live, phone: { in: variants } }, orderBy: { createdAt: "asc" }, take: 50 });
    const probe = nidInfo && nidHash ? { nid: nidInfo.nid, hash: nidHash } : undefined;
    const qr = queryRecord(q, nidInfo);
    for (const c of samePhone) {
      if (!hasSufficientInfo(qr)) break;
      const m = matchRecords(qr, candidateRecord(c, probe));
      const r = (a: string) => m.reasons.find((x) => x.attribute === a)?.result;
      const noConflict = r("dob") !== "disagree" && r("sex") !== "disagree" && r("nationalId") !== "disagree" && !demographicsConflict(c, q, nidInfo);
      if (r("mobile") === "agree" && sameFullName(q.name, c.fullName) && noConflict) return { patient: c, reusedBy: "PHONE_AND_NAME", sharedPhoneWith: [] };
    }
    return { patient: null, sharedPhoneWith: samePhone.map((c) => c.id) };
  }

  /** SHARED_PHONE_NEW_RECORD audit row (ids only, never the phone or the name). */
  async auditSharedPhone(db: Db, orgId: string, actorId: string | null, newId: string, sharedWith: string[], via: string) {
    if (!sharedWith.length) return;
    await this.audit.record({ orgId, actorId, action: "SHARED_PHONE_NEW_RECORD", entityType: "PatientRef", entityId: newId, meta: { via, sharedWithCount: sharedWith.length, sharedWith: sharedWith.slice(0, 10) } }, db);
  }

  /** Indexed, organisation scoped candidate retrieval (phone, national-id hash, MRN, external id, name prefix), at most 50 rows. */
  async retrieve(orgId: string, q: IdentityQuery, nidHash: string | null): Promise<PatientRef[]> {
    const or: Prisma.PatientRefWhereInput[] = [];
    if (nidHash) or.push({ nationalIdHash: nidHash });
    const variants = phoneVariants(q.phone);
    if (variants.length) or.push({ phone: { in: variants } });
    if (q.mrn) or.push({ mrn: q.mrn.trim().toUpperCase() });
    if (q.externalId) or.push({ externalId: q.externalId });
    if (q.passportRef) or.push({ kiorexPassportRef: q.passportRef });
    for (const n of new Set([q.name, q.nameAr, q.nameEn])) { const first = n?.trim().split(/\s+/)[0]; if (first && first.length >= 2) or.push({ fullName: { startsWith: first, mode: "insensitive" } }); }
    if (!or.length) return [];
    return this.prisma.patientRef.findMany({ where: { orgId, active: true, mergedIntoId: null, OR: or }, orderBy: { createdAt: "asc" }, take: 50 });
  }

  async match(u: AuthUser, q: IdentityQuery & { workflow?: string }): Promise<IdentityMatchResponse> {
    const out = await this.evaluate(u.orgId, q);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "patient.identity_match", entityType: "PatientRef", entityId: "match", meta: { outcome: out.outcome, candidates: out.candidates.length } });
    return out;
  }

  /** Ranked, masked candidates for a query (no audit row: the caller writes its own). Org scoped. */
  async evaluate(orgId: string, q: IdentityQuery & { workflow?: string }): Promise<IdentityMatchResponse> {
    const nid = q.nationalId && nidApplies(q.nationality) ? validateNationalIdOrThrow(q.nationalId) : null;
    const nidHash = q.nationalId ? hashNationalId(nid?.nid ?? q.nationalId) : null;
    const rec = queryRecord(q, nid);
    const sufficient = hasSufficientInfo(rec);
    const rows = sufficient ? await this.retrieve(orgId, q, nidHash) : [];
    const probe = nid && nidHash ? { nid: nid.nid, hash: nidHash } : undefined;
    const ranked = rankCandidates(rec, rows.map((r) => candidateRecord(r, probe)), undefined, { now: new Date() }).filter((r) => r.outcome !== "NO_MATCH");
    const byId = new Map(rows.map((r) => [r.id, r]));
    const candidates = ranked.slice(0, 50).map((r) => {
      const p = byId.get(r.candidateId)!;
      return {
        id: p.id, mrn: p.mrn, outcome: r.outcome, score: r.score, reasons: r.reasons, birthYear: p.dateOfBirth ? p.dateOfBirth.getUTCFullYear() : null,
        masked: { name: maskName(p.fullName), phone: maskPhone(p.phone ? normalizePhone(p.phone, "EG").e164 ?? p.phone : null), nationalId: p.nationalIdLast4 ? `${"*".repeat(10)}${p.nationalIdLast4}` : null },
      };
    });
    const outcome: MatchOutcome = !sufficient ? "INSUFFICIENT_INFO" : candidates[0]?.outcome ?? "NO_MATCH";
    const completeness = assessCompleteness(rec, DEFAULT_ONBOARDING_POLICIES.lab, q.workflow);
    return { outcome, candidates, completeness: { level: completeness.level, blocking: completeness.blocking, provisional: completeness.provisional, missingRequired: completeness.missingRequired } };
  }
}

/**
 * Shared laboratory registration policy before a specimen is taken (V4.3 sections 20 and 22): reference ranges depend on age and sex,
 * so the record needs a name, sex and date of birth. An emergency (STAT) order never blocks. Nothing is filled in for the caller.
 */
export function missingForCollection(p: { fullName: string; sex: string | null; dateOfBirth: Date | null }, stat: boolean): string[] {
  const rec = {
    nameEn: p.fullName,
    ...(p.dateOfBirth ? { dob: p.dateOfBirth.toISOString().slice(0, 10) } : {}),
    ...(p.sex === "M" ? { sex: "male" as const } : p.sex === "F" ? { sex: "female" as const } : p.sex === "OTHER" ? { sex: "other" as const } : {}),
  } as PatientRecord;
  const a = assessCompleteness(rec, DEFAULT_ONBOARDING_POLICIES.lab, stat ? "emergency" : "standard");
  return a.blocking ? a.missingRequired : [];
}
