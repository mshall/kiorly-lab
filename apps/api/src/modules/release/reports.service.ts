import { CredentialsService } from "../credentials/credentials.service";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { ucumFor } from "../../common/ucum";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { ReleaseChannel, RevokeReasonCode, RevokeRequestStatus } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { SIGNATORY_ROLES, signatoryLicenceExpired } from "../../auth/rbac";
import { AuditService } from "../../audit/audit.service";
import { MessagingAdapter } from "../../adapters/messaging.adapter";
import { StorageAdapter } from "../../adapters/storage.adapter";
import { appConfig } from "../../config/app-config";
import { D, type Db } from "../../common/db";
import { channelConsented } from "../../common/identity";
import { OrderStatusService } from "../../common/order-status.service";
import { OutboxService } from "../../outbox/outbox.service";
import { PrismaService } from "../../prisma/prisma.service";
import { qcBlockers } from "../analysis-qc";
import { renderReportPdf, type ReportModel } from "./report-pdf";
import { DeliveryService } from "./delivery.service";
import { TemplatesService } from "./templates.service";
import { ReportCorrectionsService } from "./report-corrections.service";
import { creditLinkOnce } from "../growth";
import { INACTIVE_RESULT_STATUSES } from "../../common/result-status";
import { ConsentService } from "../consent/consent.service";
import { returnReferralResults } from "../lab-network/network.service";
import { resolveRevokePolicy } from "./revoke-policy";
import { attest, attestationMatches, formatShortCode, isVerificationRef, newShortCode, newVerificationRef, normalizeShortCode, sameSha256, type AttestationInput, type VerificationStatus } from "./report-verification";

/** Contract enum (kiorly-contracts LabResultReleased.channels) for each internal release channel. */
export const CONTRACT_CHANNEL: Record<ReleaseChannel, "PATIENT_LINK" | "KIORLY_VAULT" | "KIORLY_CLINIC" | "PRINTED" | null> = {
  PRINTED: "PRINTED", PATIENT_LINK_OTP: "PATIENT_LINK", KIORLY_CLINIC_IMPORT: "KIORLY_CLINIC",
  /** Kiorly Nurse is an edition of Kiorly Clinic (ADR-031): the contract channel stays KIORLY_CLINIC. */
  KIORLY_NURSE_IMPORT: "KIORLY_CLINIC", KIORLY_VAULT: "KIORLY_VAULT",
  /** Local-only channel (doctor portal): not part of the Kiorly contract, never in the outbox event. */
  REFERRER_PORTAL: null,
  /** Lab Network: results go to the sending laboratory through the referral, not through a Kiorly contract channel. */
  LAB_NETWORK: null,
};

const sha256 = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const dlSig = (linkId: string, exp: number) => createHmac("sha256", appConfig.jwtDevSecret()).update(`dl.${linkId}.${exp}`).digest("base64url");

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(StorageAdapter) private readonly storage: StorageAdapter,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(OrderStatusService) private readonly orderStatus: OrderStatusService,
    @Inject(MessagingAdapter) private readonly messaging: MessagingAdapter,
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(DeliveryService) private readonly delivery: DeliveryService,
    @Inject(ReportCorrectionsService) private readonly corrections: ReportCorrectionsService,
    @Optional() @Inject(ConsentService) private readonly consent?: ConsentService,
    @Optional() @Inject(CredentialsService) private readonly credentials?: CredentialsService,
  ) {}

  // ------------------------------------------------------------ readiness
  /** Current (non-superseded) results of an order, plus the reasons a report cannot be signed yet. */
  async readiness(orgId: string, orderId: string) {
    const order = await this.prisma.labOrder.findFirst({
      where: { id: orderId, orgId },
      include: { items: { include: { test: { include: { analytes: true } }, results: { where: { status: { notIn: INACTIVE_RESULT_STATUSES } } } } } },
    });
    if (!order) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId } });
    const blockers: { code: string; detail?: string }[] = [];
    for (const it of order.items.filter((i) => i.status !== "CANCELLED")) {
      for (const ta of it.test.analytes) {
        const r = it.results.find((x) => x.analyteId === ta.analyteId);
        if (!r) blockers.push({ code: "RESULT_MISSING", detail: `${it.test.code}/${ta.analyteId}` });
        else if (!["MEDICAL_VALIDATED", "RELEASED"].includes(r.status)) blockers.push({ code: "NOT_MEDICALLY_VALIDATED", detail: r.id });
        else if (r.status === "MEDICAL_VALIDATED") {
          for (const b of await qcBlockers(this.prisma, r, tenant.qcValidityHours)) blockers.push({ code: b, detail: r.id });
        }
      }
    }
    return { order, ready: blockers.length === 0, blockers };
  }

  // ----------------------------------------------------------------- sign
  /** Signs a new report version (KLQC04/KLQC05). Only an authorised signatory with a licence number; immutable once created. */
  async sign(u: AuthUser, orderId: string) {
    if (!SIGNATORY_ROLES.includes(u.role) || !u.signatoryLicenceNo || signatoryLicenceExpired(u)) throw new ForbiddenException({ code: "NOT_AUTHORIZED_SIGNATORY" });
    await this.credentials?.assertCapability(u.orgId, u.staffId, "report.sign"); // OB-27 (lab.credential_register): a valid, verified licence in the register
    const { order, ready, blockers } = await this.readiness(u.orgId, orderId);
    if (!ready) throw new ConflictException({ code: blockers.some((b) => b.code.startsWith("QC_")) ? "QC_BLOCKED" : "REPORT_NOT_READY", blockers });
    const prev = await this.prisma.reportVersion.findFirst({ where: { orderId, orgId: u.orgId }, orderBy: { version: "desc" } });
    let reason: string | null = null;
    if (prev) {
      // only corrections validated AFTER the current version was signed need a new version (an already-signed, not yet released amendment does not)
      const corrected = await this.prisma.result.findMany({ where: { orgId: u.orgId, orderItem: { orderId }, supersedesResultId: { not: null }, status: "MEDICAL_VALIDATED", releasedAt: null, medicalValidatedAt: { gt: prev.signedAt } }, select: { correctionReason: true } });
      if (!corrected.length) throw new ConflictException({ code: "NO_CHANGES_TO_REPORT", message: "a new version needs a corrected result" });
      reason = [...new Set(corrected.map((c) => c.correctionReason).filter(Boolean))].join("; ");
    } else if (order.status === "CANCELLED") throw new ConflictException({ code: "ORDER_CANCELLED" });

    const version = (prev?.version ?? 0) + 1;
    const ref = newVerificationRef();
    const shortCode = newShortCode();
    const model = await this.model(u, orderId, version, reason, ref, shortCode);
    const signedAt = new Date(model.signedAt);
    const pdf = await renderReportPdf(model);
    const storageKey = `reports/${u.orgId}/${orderId}/v${version}.pdf`;
    await this.storage.put(storageKey, pdf);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.reportVersion.create({
        data: { id: model.reportId, orgId: u.orgId, orderId, version, correctionReason: reason, supersedesId: prev?.id, signedBy: u.staffId, signedAt, contentHash: sha256(pdf), storageKey, sizeBytes: pdf.length },
      });
      // ADR-064: the verification handle and (when a key is configured) the platform integrity attestation are written in the same transaction as the version.
      const k = appConfig.reportAttestationKey();
      const input: AttestationInput = { reportId: row.id, orgId: u.orgId, orderId, version, contentHash: row.contentHash, signedAt: row.signedAt };
      const ver = await tx.reportVerification.create({ data: { orgId: u.orgId, reportVersionId: row.id, ref, shortCode, assurance: k ? "PLATFORM_ATTESTED" : "HASH_ONLY", attestation: k ? attest(input, k.key) : null, attestationKid: k ? k.kid : null } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.sign", entityType: "ReportVersion", entityId: row.id, meta: { version, corrected: Boolean(prev), assurance: ver.assurance } }, tx);
      await this.corrections.sync(tx, u.orgId, row.id, u.staffId); // G01 S08: a version above 1 opens a correction record with its affected recipients
      return { ...row, verification: { ref, shortCode: formatShortCode(shortCode), assurance: ver.assurance, url: `${appConfig.publicBaseUrl()}/verify/${ref}` } };
    });
  }

  private async model(u: AuthUser, orderId: string, version: number, reason: string | null, ref: string, shortCode: string): Promise<ReportModel> {
    const order = await this.prisma.labOrder.findFirstOrThrow({ where: { id: orderId, orgId: u.orgId }, include: { patient: true, specimens: true } });
    const lab = await this.prisma.lab.findUniqueOrThrow({ where: { id: order.labId } });
    const results = await this.prisma.result.findMany({
      where: { orgId: u.orgId, orderItem: { orderId }, status: { in: ["MEDICAL_VALIDATED", "RELEASED"] } },
      include: { analyte: true, orderItem: { include: { test: true } } }, orderBy: [{ orderItem: { createdAt: "asc" } }],
    });
    const collected = order.specimens.map((s) => s.collectedAt).filter(Boolean).sort()[0];
    const reportId = `rep_${randomBytes(12).toString("hex")}`;
    const template = await this.templates.resolve(u.orgId, order.labId, `${appConfig.publicBaseUrl()}/verify/${ref}`);
    const flagShort = (f: string) => ({ NORMAL: "", LOW: "L", HIGH: "H", CRITICAL_LOW: "LL", CRITICAL_HIGH: "HH", ABNORMAL: "A" })[f] ?? f;
    return {
      reportId, verifyCode: formatShortCode(shortCode), template, version, labName: lab.name, licenceNo: lab.licenceNo, orderNumber: order.orderNumber ?? order.id,
      accessions: order.specimens.filter((s) => s.status !== "REJECTED" && !s.parentSpecimenId).map((s) => s.accessionNumber),
      patient: { name: order.patient.fullName, sex: order.patient.sex, dateOfBirth: order.patient.dateOfBirth?.toISOString().slice(0, 10) ?? null },
      collectedAt: collected ? collected.toISOString() : null, signedBy: u.displayName, signatoryLicenceNo: u.signatoryLicenceNo ?? "", signedAt: new Date().toISOString(), correctionReason: reason,
      lines: results.map((r) => ({
        test: r.orderItem.test.nameEn, testAr: r.orderItem.test.nameAr, analyteAr: r.analyte.nameAr, analyte: r.analyte.nameEn, value: r.valueNumeric != null ? D(r.valueNumeric).toFixed(r.analyte.precision) : (r.valueText ?? ""), unit: r.unit ?? "",
        range: r.refLow != null || r.refHigh != null ? `${r.refLow != null ? D(r.refLow) : ""} - ${r.refHigh != null ? D(r.refHigh) : ""}` : "", flag: flagShort(r.flag),
      })),
    };
  }

  // -------------------------------------------------------------- release
  /**
   * Releases a signed report version on one or more channels. safety.lab.consent_enforcement: each channel needs the order's recorded
   * consent. safety.lab.authorized_release: the version must exist (signed) and all covered results must pass the QC gate; the DB re-checks.
   */
  async release(u: AuthUser, reportId: string, channels: ReleaseChannel[]) {
    if (!channels.length) throw new BadRequestException({ code: "CHANNEL_REQUIRED" });
    const rv = await this.prisma.reportVersion.findFirst({ where: { id: reportId, orgId: u.orgId }, include: { order: { include: { patient: true } } } });
    if (!rv) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    if ((await this.prisma.reportVerification.findUnique({ where: { reportVersionId: rv.id }, select: { revokedAt: true } }))?.revokedAt) throw new ConflictException({ code: "REPORT_REVOKED" });
    const latest = await this.prisma.reportVersion.findFirst({ where: { orderId: rv.orderId }, orderBy: { version: "desc" } });
    if (latest && latest.id !== rv.id) throw new ConflictException({ code: "REPORT_SUPERSEDED", latestVersion: latest.version });
    // OB-27: whoever presses release, the report goes out only while its signatory still holds a valid licence (lapsed or revoked since signing => held)
    await this.credentials?.assertCapability(u.orgId, rv.signedBy, "report.release");
    const missing = [...new Set(channels)].filter((c) => !channelConsented(rv.order.consentShareChannels, c));
    if (missing.length) throw new ConflictException({ code: "CONSENT_REQUIRED", channels: missing });
    const { blockers } = await this.readiness(u.orgId, rv.orderId);
    if (blockers.length) throw new ConflictException({ code: blockers.some((b) => b.code.startsWith("QC_")) ? "QC_BLOCKED" : "REPORT_NOT_READY", blockers });

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    const token = randomBytes(24).toString("base64url");
    const out = await this.prisma.$transaction(async (tx) => {
      // 1) results become RELEASED against this signed version (DB trigger re-checks QC + signature)
      const toRelease = await tx.result.findMany({ where: { orgId: u.orgId, orderItem: { orderId: rv.orderId }, status: "MEDICAL_VALIDATED" } });
      const now = new Date();
      for (const r of toRelease) await tx.result.update({ where: { id: r.id }, data: { status: "RELEASED", releasedAt: now, releasedReportVersionId: rv.id } });
      await tx.orderItem.updateMany({ where: { orderId: rv.orderId, status: { in: ["VALIDATED", "RESULTED"] } }, data: { status: "RELEASED" } });
      for (const it of await tx.orderItem.findMany({ where: { orderId: rv.orderId }, select: { id: true } })) await this.orderStatus.refreshItem(tx, it.id);

      // 2) release records + secure link
      let link = await tx.reportShareLink.findFirst({ where: { reportVersionId: rv.id, revokedAt: null }, orderBy: { createdAt: "desc" } });
      let secureLink: string;
      if (!link) {
        link = await tx.reportShareLink.create({ data: { orgId: u.orgId, reportVersionId: rv.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + appConfig.reportLinkTtlDays() * 86_400_000) } });
        secureLink = `${appConfig.publicBaseUrl()}/r/${token}`;
      } else {
        // the plaintext token is only known at creation; re-issue for additional channels
        await tx.reportShareLink.update({ where: { id: link.id }, data: { tokenHash: sha256(token) } });
        secureLink = `${appConfig.publicBaseUrl()}/r/${token}`;
      }
      // K2 (12.1, T10): a corrected version is the latest authorised revision. The patient links of the versions it supersedes stop working at the moment it is released
      // (before this, the old link kept serving the old, wrong PDF after the correction). The version rows and signed PDFs are kept for the audit trail.
      if (rv.version > 1) {
        const stale = await tx.reportShareLink.updateMany({ where: { orgId: u.orgId, revokedAt: null, reportVersion: { orderId: rv.orderId, version: { lt: rv.version } } }, data: { revokedAt: now } });
        if (stale.count) await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.links_superseded", entityType: "ReportVersion", entityId: rv.id, meta: { version: rv.version, links: stale.count } }, tx);
      }
      const recs = [];
      for (const ch of [...new Set(channels)]) {
        const existing = await tx.releaseRecord.findFirst({ where: { reportVersionId: rv.id, channel: ch } });
        if (existing) continue;
        recs.push(await tx.releaseRecord.create({ data: { orgId: u.orgId, reportVersionId: rv.id, channel: ch, consentRef: `order:${rv.orderId}:${rv.order.consentCapturedAt?.toISOString() ?? "n/a"}`, secureLinkId: link.id, releasedBy: u.staffId } }));
      }
      const allChannels = (await tx.releaseRecord.findMany({ where: { reportVersionId: rv.id } })).map((r) => CONTRACT_CHANNEL[r.channel]).filter((c): c is NonNullable<typeof c> => c !== null);
      await this.orderStatus.refreshOrder(tx, rv.orderId);
      await creditLinkOnce(tx, u.orgId, rv.orderId, "completed", now); // GRW-P4-B2: counted once per order, no-op without a PROVIDER_LED acquisition block

      // 3) outbox (contract-validated, no raw values) — same transaction
      if (allChannels.length) await this.outbox.enqueue(
        {
          orgId: u.orgId, type: "LabResultReleased", aggregateType: "LabReport", aggregateId: rv.id,
          data: { reportId: rv.id, orderId: rv.orderId, labId: rv.order.labId, patientRef: rv.order.patient.externalId ?? rv.order.patient.id, reportVersion: rv.version, signedAt: rv.signedAt.toISOString(), secureLink, channels: [...new Set(allChannels)] },
          eventId: `evt_labrel_${rv.id}_${[...new Set(allChannels)].sort().join("-")}`,
        },
        tx,
      );
      // 3b) ADR-080: structured results travel ONLY to a consenting vault: the order consents to KIORLY_VAULT, a released vault record exists and the vault issued a consent reference
      if (allChannels.includes("KIORLY_VAULT") && rv.order.consentShareChannels.includes("KIORLY_VAULT")) {
        if (rv.order.vaultConsentToken) await this.enqueueStructured(tx, u.orgId, rv, now);
        else await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.structured_not_shared", entityType: "ReportVersion", entityId: rv.id, meta: { reason: "NO_VAULT_CONSENT_TOKEN" } }, tx);
      }
      // 3c) ADR-080 amendment (G-XP-05, 3 Dec 2026): the ordering clinic gets the same values on the direct path as on the Kiorly relay, under its own import
      // consent. Its own copy (no Kiorly row), one per version, so a correction's values replace the old ones; consent is re-checked at dispatch.
      if (appConfig.clinicEvents()) {
        const imp = (await tx.releaseRecord.findMany({ where: { reportVersionId: rv.id, channel: { in: ["KIORLY_CLINIC_IMPORT", "KIORLY_NURSE_IMPORT"] } }, select: { id: true, channel: true }, orderBy: { releasedAt: "asc" } }))
          .find((r) => rv.order.consentShareChannels.includes(r.channel));
        if (imp) await this.enqueueStructured(tx, u.orgId, rv, now, { channel: imp.channel as "KIORLY_CLINIC_IMPORT" | "KIORLY_NURSE_IMPORT", consentRef: imp.id });
      }
      if (rv.version > 1) {
        await this.outbox.enqueue({ orgId: u.orgId, type: "LabReportCorrected", aggregateType: "LabReport", aggregateId: rv.id, data: { reportId: rv.id, orderId: rv.orderId, reportVersion: rv.version }, eventId: `evt_labcorr_${rv.id}` }, tx);
      }
      for (const r of recs) await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.release", entityType: "ReleaseRecord", entityId: r.id, meta: { channel: r.channel, version: rv.version } }, tx);

      // 4) notifications (never raw values; templates TODO_NEEDS_HUMAN)
      const phone = rv.order.patient.phone;
      if (phone && channels.includes("PATIENT_LINK_OTP")) {
        await this.messaging.send({ orgId: u.orgId, channel: "WHATSAPP", purpose: rv.version > 1 ? "REPORT_CORRECTED" : "RESULT_READY", recipientRef: phone, templateId: rv.version > 1 ? "TODO_NEEDS_HUMAN_REPORT_CORRECTED" : "TODO_NEEDS_HUMAN_RESULT_READY", params: { link: secureLink, locale: rv.order.patient.preferredLocale, orderNumber: rv.order.orderNumber ?? rv.orderId }, relatedType: "ReportVersion", relatedId: rv.id }, tx);
      }
      if (rv.version > 1 && rv.order.referringDoctorPhone) {
        await this.messaging.send({ orgId: u.orgId, channel: "WHATSAPP", purpose: "REPORT_CORRECTED", recipientRef: rv.order.referringDoctorPhone, templateId: "TODO_NEEDS_HUMAN_REPORT_CORRECTED", params: { orderNumber: rv.order.orderNumber ?? rv.orderId }, relatedType: "ReportVersion", relatedId: rv.id }, tx);
      }
      await this.corrections.sync(tx, u.orgId, rv.id, u.staffId); // G01 S08: release moves the correction to RELEASED_PARTIAL or COMPLETE
      return { reportId: rv.id, version: rv.version, channels: [...new Set(allChannels)], secureLink, newlyReleased: recs.map((r) => r.channel) };
    });
    void tenant;
    await returnReferralResults(this.prisma, { id: rv.id, orgId: u.orgId, orderId: rv.orderId, version: rv.version, signedAt: rv.signedAt }, this.consent?.enabled() ? async (ref) => { const o = await this.prisma.labOrder.findFirst({ where: { id: ref.fromOrderId, orgId: ref.fromOrgId }, select: { patientId: true } }); return o ? this.consent!.gate(ref.fromOrgId, o.patientId, ref.toOrgId, "results") : { allowed: false, reason: "sending order not found" }; } : undefined); // L-P1-5: a referred order sends its results home (E19: only with the patient's consent when the check is on)
    await this.prisma.electronicLabOrder.updateMany({ where: { orgId: u.orgId, linkedLabOrderId: rv.orderId, status: "ACCEPTED" }, data: { status: "FULFILLED" } }); // L-P1-1: the issuer's order is done once a report is released
    // referrer delivery preferences (consent-checked, best effort: never fails the release)
    await this.delivery.autoDeliverToReferrer(u, rv.id);
    return out;
  }

  /** LabStructuredResultsShared (contracts 1.17.0): original value, unit, interval, method and performing lab are preserved; a numeric value is sent as a number, never rounded. */
  private async enqueueStructured(tx: Db, orgId: string, rv: { id: string; orderId: string; version: number; order: { labId: string; vaultConsentToken: string | null; consentCapturedAt: Date | null; patient: { id: string; externalId: string | null } } }, releasedAt: Date, clinic?: { channel: "KIORLY_CLINIC_IMPORT" | "KIORLY_NURSE_IMPORT"; consentRef: string }) {
    const [rows, lab, tenant, ver, specs] = await Promise.all([
      tx.result.findMany({ where: { orgId, releasedReportVersionId: rv.id, status: "RELEASED" }, include: { analyte: true, orderItem: { include: { test: true } }, instrument: true }, orderBy: { enteredAt: "asc" } }),
      tx.lab.findUniqueOrThrow({ where: { id: rv.order.labId } }),
      tx.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } }),
      tx.reportVerification.findUnique({ where: { reportVersionId: rv.id }, select: { ref: true } }),
      tx.specimen.findMany({ where: { orderId: rv.orderId, collectedAt: { not: null } }, select: { collectedAt: true }, orderBy: { collectedAt: "asc" }, take: 1 }),
    ]);
    if (!rows.length) return;
    // contracts 1.18.0: no consent evidence, no event. The release path already requires the KIORLY_VAULT channel and the vault's consent reference; the capture time is the evidence's anchor.
    // the clinic's consent token is the release record of its import channel (opaque id; the record carries the consent reference); the vault's is the vault-issued token
    const consentToken = clinic ? clinic.consentRef : rv.order.vaultConsentToken;
    if (!rv.order.consentCapturedAt || !consentToken) { await this.audit.record({ orgId, actorId: null, action: "report.structured_not_shared", entityType: "ReportVersion", entityId: rv.id, meta: { reason: "NO_CONSENT_EVIDENCE", ...(clinic ? { channel: clinic.channel } : {}) } }, tx); return; }
    const items = rows.slice(0, 500).map((r) => {
      const numeric = r.valueNumeric != null;
      const t = r.analyte.valueType;
      return {
        testCode: r.orderItem.test.code.slice(0, 64), ...(r.analyte.loincCode ? { loincNum: r.analyte.loincCode.slice(0, 16) } : r.orderItem.test.loincCode ? { loincNum: r.orderItem.test.loincCode.slice(0, 16) } : {}),
        analyteName: r.analyte.nameEn.slice(0, 200), valueType: numeric ? "NUMERIC" as const : (t === "CHOICE" || t === "SEMI_QUANT") ? "QUALITATIVE" as const : "TEXT" as const,
        value: numeric ? Number(D(r.valueNumeric!).toString()) : (r.valueText ?? "").slice(0, 2000), ...(r.unit ? { unit: r.unit.slice(0, 40) } : {}), ...(ucumFor(r.unit) ? { ucumUnit: ucumFor(r.unit)! } : {}),
        refLow: r.refLow != null ? Number(D(r.refLow).toString()) : null, refHigh: r.refHigh != null ? Number(D(r.refHigh).toString()) : null, flag: r.flag,
        ...(r.instrument ? { method: (r.instrument.model ?? r.instrument.name).slice(0, 120) } : {}),
      };
    });
    const scope = clinic ? clinic.channel : "KIORLY_VAULT";
    const event = {
      orgId, type: "LabStructuredResultsShared" as const, aggregateType: "LabReport", aggregateId: rv.id, eventId: clinic ? `evt_labstructc_${rv.id}` : `evt_labstruct_${rv.id}`,
      data: {
        reportId: rv.id, orderId: rv.orderId, reportVersion: rv.version, patientRef: rv.order.patient.externalId ?? rv.order.patient.id, consentToken,
        consentEvidence: { capturedAt: rv.order.consentCapturedAt.toISOString(), channel: scope, scope: [scope] },
        ...(ver ? { verifyRef: ver.ref } : {}), performingLab: { labId: rv.order.labId, name: tenant.name.slice(0, 200), branch: lab.name.slice(0, 200) },
        ...(specs[0]?.collectedAt ? { collectedAt: specs[0].collectedAt.toISOString() } : {}), releasedAt: releasedAt.toISOString(), items,
      },
    };
    if (clinic) await this.outbox.enqueueForClinic(event, tx);
    else await this.outbox.enqueue(event, tx);
  }

  // ------------------------------------------------ public verification (ADR-064)
  /**
   * Status of one report version for the public. Never returns patient data, order ids or result values. `INTEGRITY_FAILED` means the stored attestation
   * no longer matches the stored identity and hash (database tampering or a rotated key): it is reported, never hidden. Without the attestation key in this
   * environment an attested row is reported as `KEY_UNAVAILABLE`, not as verified.
   */
  private async publicStatus(rv: { id: string; orgId: string; orderId: string; version: number; signedAt: Date; contentHash: string; order: { labId: string } }, ver: { assurance: "HASH_ONLY" | "PLATFORM_ATTESTED"; attestation: string | null; attestationKid: string | null; revokedAt: Date | null } | null) {
    const [latest, lab] = await Promise.all([
      this.prisma.reportVersion.findFirst({ where: { orderId: rv.orderId }, orderBy: { version: "desc" }, select: { version: true } }),
      this.prisma.lab.findUnique({ where: { id: rv.order.labId }, select: { name: true } }),
    ]);
    let integrity: "ATTESTATION_OK" | "NOT_ATTESTED" | "KEY_UNAVAILABLE" | "FAILED" = "NOT_ATTESTED";
    if (ver?.assurance === "PLATFORM_ATTESTED" && ver.attestation) {
      const key = appConfig.reportAttestationKeyFor(ver.attestationKid);
      integrity = !key ? "KEY_UNAVAILABLE" : attestationMatches({ reportId: rv.id, orgId: rv.orgId, orderId: rv.orderId, version: rv.version, contentHash: rv.contentHash, signedAt: rv.signedAt }, ver.attestation, key) ? "ATTESTATION_OK" : "FAILED";
    }
    const latestVersion = latest?.version ?? rv.version;
    const superseded = latestVersion > rv.version;
    const status: VerificationStatus = ver?.revokedAt ? "REVOKED" : integrity === "FAILED" ? "INTEGRITY_FAILED" : superseded ? "SUPERSEDED" : "VALID";
    const authentic = status === "VALID" || status === "SUPERSEDED";
    return {
      status, valid: authentic, authentic, superseded, latestVersion, version: rv.version, lab: lab?.name ?? null, signedAt: rv.signedAt, revokedAt: ver?.revokedAt ?? null,
      assurance: ver ? ver.assurance : ("LEGACY_UNATTESTED" as const), integrity,
      /** Always true: the platform attestation is not a legally recognised individual signature or an organisational seal. */
      notALegalSignature: true,
    };
  }

  private async byRef(input: string) {
    const code = isVerificationRef(input) ? null : normalizeShortCode(input);
    if (!isVerificationRef(input) && !code) throw new NotFoundException({ code: "VERIFICATION_NOT_FOUND" });
    const ver = await this.prisma.reportVerification.findUnique({ where: code ? { shortCode: code } : { ref: input }, include: { reportVersion: { include: { order: { select: { labId: true } } } } } });
    // one answer for malformed, unknown and (to a caller without the secret) every non-existent handle: no enumeration signal
    if (!ver) throw new NotFoundException({ code: "VERIFICATION_NOT_FOUND" });
    return ver;
  }

  /** QR target: `GET /public/verify/ref/:ref` (the opaque ref or the typed short code). */
  async verifyByRef(input: string) {
    const ver = await this.byRef(input);
    return this.publicStatus(ver.reportVersion, ver);
  }

  /** Tamper check: does the document the caller holds (its SHA-256, computed on their device) equal the signed one? Nothing is uploaded. */
  async checkDocument(input: string, sha256Hex: string) {
    const ver = await this.byRef(input);
    const s = await this.publicStatus(ver.reportVersion, ver);
    return { ...s, documentMatches: sameSha256(sha256Hex, ver.reportVersion.contentHash) };
  }

  /** Legacy route `/public/verify/:reportId` (printed QR codes from before ADR-064 keep working). Revocation applies to them too. */
  async verifyPublic(reportId: string) {
    const rv = await this.prisma.reportVersion.findUnique({ where: { id: reportId }, include: { order: { select: { labId: true } }, verification: true } });
    if (!rv) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    return { ...(await this.publicStatus(rv, rv.verification)), legacy: !rv.verification };
  }

  /** Staff: verification handle of a version in their own lab. */
  async verificationOf(orgId: string, reportId: string) {
    const rv = await this.prisma.reportVersion.findFirst({ where: { id: reportId, orgId }, include: { verification: true } });
    if (!rv) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    const v = rv.verification;
    if (!v) return { reportId, legacy: true, assurance: "LEGACY_UNATTESTED" as const, ref: null, shortCode: null, url: null, revokedAt: null, notALegalSignature: true };
    return { reportId, legacy: false, assurance: v.assurance, ref: v.ref, shortCode: formatShortCode(v.shortCode), url: `${appConfig.publicBaseUrl()}/verify/${v.ref}`, attestationKid: v.attestationKid, revokedAt: v.revokedAt, revokedReason: v.revokedReason, notALegalSignature: true };
  }

  /**
   * Revokes a signed report version: public verification answers REVOKED, its patient links stop working, release and delivery are refused. The signed PDF and
   * the version row are kept (nothing is deleted); the lab follows with the normal correction workflow. Authorised signatory only, closed reason code plus
   * free-text reason (the text stays inside the lab). ADR-080 maker-checker: with two or more active signatories (or the policy set) this creates a request that a
   * DIFFERENT authorised signatory must approve; with one signatory it revokes at once and records the exception. Both steps are audited.
   * A version signed before ADR-064 gets its handle created here, already revoked, so the legacy QR also answers REVOKED.
   */
  async revoke(u: AuthUser, reportId: string, reason: string, reasonCode: RevokeReasonCode = "OTHER") {
    this.assertSignatory(u);
    const why = reason.trim();
    if (why.length < 10 || why.length > 500) throw new BadRequestException({ code: "REVOKE_REASON_REQUIRED", message: "a reason of 10 to 500 characters is required" });
    const rv = await this.prisma.reportVersion.findFirst({ where: { id: reportId, orgId: u.orgId }, include: { verification: true } });
    if (!rv) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    if (rv.verification?.revokedAt) throw new ConflictException({ code: "ALREADY_REVOKED" });
    const policy = await this.revokePolicy(u.orgId);
    if (policy.mode === "SINGLE") {
      await this.prisma.$transaction((tx) => this.executeRevoke(tx, u, rv, { reason: why, reasonCode, approvedBy: null, exception: policy.exception, exceptionCode: policy.exceptionCode }));
      return { status: "REVOKED" as const, exception: policy.exception, ...(await this.verificationOf(u.orgId, reportId)) };
    }
    try {
      const req = await this.prisma.$transaction(async (tx) => {
        const r = await tx.reportRevocationRequest.create({ data: { orgId: u.orgId, reportVersionId: rv.id, reasonCode, reason: why, requestedBy: u.staffId } });
        await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.revoke_requested", entityType: "ReportVersion", entityId: rv.id, meta: { requestId: r.id, version: rv.version, reasonCode } }, tx);
        return r;
      });
      return { status: "PENDING_APPROVAL" as const, requestId: req.id, reasonCode, requestedBy: u.staffId, needsDifferentSignatory: true };
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "REVOKE_ALREADY_REQUESTED" });
      throw e;
    }
  }

  private assertSignatory(u: AuthUser) {
    if (!SIGNATORY_ROLES.includes(u.role) || !u.signatoryLicenceNo || signatoryLicenceExpired(u)) throw new ForbiddenException({ code: "NOT_AUTHORIZED_SIGNATORY" });
  }

  async revokePolicy(orgId: string) {
    const [t, n] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { reportRevokeApproval: true } }),
      this.prisma.staffUser.count({ where: { orgId, active: true, role: { in: [...SIGNATORY_ROLES] }, signatoryLicenceNo: { not: null } } }),
    ]);
    return { ...resolveRevokePolicy(t.reportRevokeApproval, n), activeSignatories: n, setting: t.reportRevokeApproval };
  }

  async listRevocations(orgId: string, status?: RevokeRequestStatus) {
    return this.prisma.reportRevocationRequest.findMany({ where: { orgId, ...(status ? { status } : {}) }, orderBy: { requestedAt: "desc" }, take: 200 });
  }

  /** Second authorised signatory approves: the revocation is executed in the same transaction. The requester can never approve (also a database check). */
  async approveRevocation(u: AuthUser, requestId: string) {
    this.assertSignatory(u);
    const req = await this.prisma.reportRevocationRequest.findFirst({ where: { id: requestId, orgId: u.orgId } });
    if (!req) throw new NotFoundException({ code: "REVOCATION_REQUEST_NOT_FOUND" });
    if (req.status !== "PENDING") throw new ConflictException({ code: "REVOCATION_REQUEST_NOT_PENDING", status: req.status });
    if (req.requestedBy === u.staffId) throw new ForbiddenException({ code: "SECOND_SIGNATORY_REQUIRED", message: "a different authorised signatory must approve" });
    const rv = await this.prisma.reportVersion.findFirstOrThrow({ where: { id: req.reportVersionId, orgId: u.orgId }, include: { verification: true } });
    if (rv.verification?.revokedAt) throw new ConflictException({ code: "ALREADY_REVOKED" });
    await this.prisma.$transaction(async (tx) => {
      await tx.reportRevocationRequest.update({ where: { id: req.id }, data: { status: "APPROVED", decidedBy: u.staffId, decidedAt: new Date() } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.revoke_approved", entityType: "ReportVersion", entityId: rv.id, meta: { requestId: req.id, requestedBy: req.requestedBy, version: rv.version } }, tx);
      await this.executeRevoke(tx, u, rv, { reason: req.reason, reasonCode: req.reasonCode, approvedBy: u.staffId, exception: false, exceptionCode: null, requestedBy: req.requestedBy });
    });
    return { status: "REVOKED" as const, ...(await this.verificationOf(u.orgId, rv.id)) };
  }

  /** Another signatory rejects, or the requester withdraws. Nothing is revoked. */
  async declineRevocation(u: AuthUser, requestId: string, note: string | undefined) {
    this.assertSignatory(u);
    const req = await this.prisma.reportRevocationRequest.findFirst({ where: { id: requestId, orgId: u.orgId } });
    if (!req) throw new NotFoundException({ code: "REVOCATION_REQUEST_NOT_FOUND" });
    if (req.status !== "PENDING") throw new ConflictException({ code: "REVOCATION_REQUEST_NOT_PENDING", status: req.status });
    const status: RevokeRequestStatus = req.requestedBy === u.staffId ? "CANCELLED" : "REJECTED";
    await this.prisma.$transaction(async (tx) => {
      await tx.reportRevocationRequest.update({ where: { id: req.id }, data: { status, decidedBy: u.staffId, decidedAt: new Date(), decisionNote: note?.slice(0, 500) ?? null } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: status === "CANCELLED" ? "report.revoke_cancelled" : "report.revoke_rejected", entityType: "ReportVersion", entityId: req.reportVersionId, meta: { requestId: req.id } }, tx);
    });
    return { requestId: req.id, status };
  }

  /** The one place a revocation is written (single and two-person paths): verification row, share links, audit, and the LabReportRevoked event (integrated tenants only). */
  private async executeRevoke(
    tx: Db,
    u: AuthUser,
    rv: { id: string; orderId: string; version: number; verification: { id: string } | null; orgId: string },
    x: { reason: string; reasonCode: RevokeReasonCode; approvedBy: string | null; exception: boolean; exceptionCode: string | null; requestedBy?: string },
  ) {
    const now = new Date();
    const extra = { revokeReasonCode: x.reasonCode, revokeApprovedBy: x.approvedBy, revokeException: x.exception };
    if (rv.verification) await tx.reportVerification.update({ where: { id: rv.verification.id }, data: { revokedAt: now, revokedBy: x.requestedBy ?? u.staffId, revokedReason: x.reason, ...extra } });
    else await tx.reportVerification.create({ data: { orgId: u.orgId, reportVersionId: rv.id, ref: newVerificationRef(), shortCode: newShortCode(), assurance: "HASH_ONLY", revokedAt: now, revokedBy: x.requestedBy ?? u.staffId, revokedReason: x.reason, ...extra } });
    const links = await tx.reportShareLink.updateMany({ where: { reportVersionId: rv.id, revokedAt: null }, data: { revokedAt: now } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "report.revoke", entityType: "ReportVersion", entityId: rv.id, meta: { version: rv.version, linksRevoked: links.count, legacy: !rv.verification, reasonCode: x.reasonCode, twoPerson: Boolean(x.approvedBy), exception: x.exception, exceptionCode: x.exceptionCode } }, tx);
    const order = await tx.labOrder.findUniqueOrThrow({ where: { id: rv.orderId }, include: { patient: { select: { id: true, externalId: true } } } });
    await this.outbox.enqueue(
      { orgId: u.orgId, type: "LabReportRevoked", aggregateType: "LabReport", aggregateId: rv.id, eventId: `evt_labrevoke_${rv.id}`,
        data: { reportId: rv.id, orderId: rv.orderId, labId: order.labId, patientRef: order.patient.externalId ?? order.patient.id, reportVersion: rv.version, reasonCode: x.reasonCode, revokedAt: now.toISOString() } },
      tx,
    );
  }

  // ----------------------------------------------------------------- reads
  async listForOrder(orgId: string, orderId: string) {
    if (!(await this.prisma.labOrder.findFirst({ where: { id: orderId, orgId }, select: { id: true } }))) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    return this.prisma.reportVersion.findMany({ where: { orgId, orderId }, include: { releases: { select: { channel: true, releasedAt: true } } }, orderBy: { version: "desc" } });
  }

  /**
   * Release queue. `readyToSign`: validated orders that need a (new) report version, i.e. never signed, or signed but carrying a corrected result
   * not yet covered by a version (an amendment). `readyToRelease`: validated orders whose current version is signed, has no pending amendment and
   * is not released yet (sign would answer 409 NO_CHANGES_TO_REPORT). `signedNotReleased`: every signed version without a release record.
   */
  async releaseQueue(orgId: string) {
    const validated = await this.prisma.labOrder.findMany({ where: { orgId, status: "VALIDATED" }, include: { patient: { select: { fullName: true } } }, orderBy: { createdAt: "asc" }, take: 200 });
    const ids = validated.map((o) => o.id);
    const [versions, corrected] = ids.length
      ? await Promise.all([
          this.prisma.reportVersion.findMany({ where: { orgId, orderId: { in: ids } }, select: { orderId: true, signedAt: true } }),
          this.prisma.result.findMany({ where: { orgId, orderItem: { orderId: { in: ids } }, supersedesResultId: { not: null }, status: "MEDICAL_VALIDATED", releasedAt: null }, select: { medicalValidatedAt: true, orderItem: { select: { orderId: true } } } }),
        ])
      : [[], []];
    const lastSigned = new Map<string, Date>();
    for (const v of versions) if (!lastSigned.has(v.orderId) || v.signedAt > lastSigned.get(v.orderId)!) lastSigned.set(v.orderId, v.signedAt);
    const signed = new Set(lastSigned.keys());
    // an amendment needs a NEW version only when its corrected result was validated after the current version was signed
    const amended = new Set(corrected.filter((c) => { const at = lastSigned.get(c.orderItem.orderId); return at && c.medicalValidatedAt && c.medicalValidatedAt > at; }).map((c) => c.orderItem.orderId));
    const row = (o: (typeof validated)[number]) => ({ orderId: o.id, orderNumber: o.orderNumber, patient: o.patient.fullName });
    const needsSignature = validated.filter((o) => !signed.has(o.id) || amended.has(o.id));
    const alreadySigned = validated.filter((o) => signed.has(o.id) && !amended.has(o.id));
    const unreleased = await this.prisma.reportVersion.findMany({ where: { orgId, releases: { none: {} }, OR: [{ verification: null }, { verification: { revokedAt: null } }] }, include: { order: { select: { orderNumber: true, consentShareChannels: true, patient: { select: { fullName: true } } } } }, orderBy: { createdAt: "asc" }, take: 200 });
    return {
      readyToSign: needsSignature.map(row),
      readyToRelease: alreadySigned.map(row),
      signedNotReleased: unreleased.map((r) => ({ reportId: r.id, version: r.version, orderId: r.orderId, orderNumber: r.order.orderNumber, patient: r.order.patient.fullName, consent: r.order.consentShareChannels })),
    };
  }

  async pdf(orgId: string, reportId: string): Promise<Buffer> {
    const rv = await this.prisma.reportVersion.findFirst({ where: { id: reportId, orgId } });
    if (!rv) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    return this.storage.get(rv.storageKey);
  }

  // ---------------------------------------------- public secure link (OTP)
  private async link(token: string) {
    const link = await this.prisma.reportShareLink.findUnique({ where: { tokenHash: sha256(token) }, include: { reportVersion: { include: { order: { include: { patient: true, } } } } } });
    if (!link || link.revokedAt || link.expiresAt < new Date()) throw new NotFoundException({ code: "LINK_INVALID" });
    return link;
  }

  /** Public view: no clinical data, only that a report exists and where the OTP goes (masked). */
  async publicInfo(token: string) {
    const l = await this.link(token);
    const p = l.reportVersion.order.patient.phone;
    return { valid: true, reportVersion: l.reportVersion.version, requiresOtp: true, maskedPhone: p ? `${"*".repeat(Math.max(p.length - 3, 0))}${p.slice(-3)}` : null };
  }

  private async assertPatientLinkConsent(reportVersionId: string) {
    const rec = await this.prisma.releaseRecord.findFirst({ where: { reportVersionId, channel: "PATIENT_LINK_OTP" } });
    if (!rec) throw new ForbiddenException({ code: "CONSENT_REQUIRED", message: "report was not released on the patient link channel" });
  }

  async requestOtp(token: string) {
    const l = await this.link(token);
    await this.assertPatientLinkConsent(l.reportVersionId);
    const phone = l.reportVersion.order.patient.phone;
    if (!phone) throw new ConflictException({ code: "NO_CONTACT_ON_FILE" });
    if (l.otpExpiresAt && l.otpExpiresAt.getTime() - 9 * 60_000 > Date.now()) throw new HttpException({ code: "OTP_RECENTLY_SENT" }, 429);
    const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.prisma.reportShareLink.update({ where: { id: l.id }, data: { otpHash: sha256(`${l.id}:${otp}`), otpExpiresAt: new Date(Date.now() + 10 * 60_000), otpAttempts: 0 } });
    await this.messaging.send({ orgId: l.orgId, channel: "SMS", purpose: "REPORT_OTP", recipientRef: phone, templateId: "TODO_NEEDS_HUMAN_REPORT_OTP", params: { otp, locale: l.reportVersion.order.patient.preferredLocale }, relatedType: "ReportShareLink", relatedId: l.id });
    await this.audit.record({ orgId: l.orgId, actorId: null, action: "report.otp_sent", entityType: "ReportShareLink", entityId: l.id });
    return { sent: true };
  }

  async verifyOtp(token: string, otp: string) {
    const l = await this.link(token);
    await this.assertPatientLinkConsent(l.reportVersionId);
    if (!l.otpHash || !l.otpExpiresAt || l.otpExpiresAt < new Date()) throw new ConflictException({ code: "OTP_NOT_REQUESTED_OR_EXPIRED" });
    if (l.otpAttempts >= 5) {
      await this.prisma.reportShareLink.update({ where: { id: l.id }, data: { otpHash: null } });
      throw new HttpException({ code: "OTP_LOCKED" }, 429);
    }
    const ok = (() => {
      const a = Buffer.from(sha256(`${l.id}:${otp}`));
      const b = Buffer.from(l.otpHash!);
      return a.length === b.length && timingSafeEqual(a, b);
    })();
    if (!ok) {
      await this.prisma.reportShareLink.update({ where: { id: l.id }, data: { otpAttempts: { increment: 1 } } });
      throw new ForbiddenException({ code: "OTP_INVALID" });
    }
    await this.prisma.reportShareLink.update({ where: { id: l.id }, data: { verifiedAt: new Date(), otpHash: null, otpAttempts: 0 } });
    await this.audit.record({ orgId: l.orgId, actorId: null, action: "report.link_verified", entityType: "ReportShareLink", entityId: l.id });
    const exp = Date.now() + 10 * 60_000;
    return { downloadToken: `${exp}.${dlSig(l.id, exp)}`, expiresAt: new Date(exp).toISOString() };
  }

  async publicPdf(token: string, dl: string): Promise<Buffer> {
    const l = await this.link(token);
    await this.assertPatientLinkConsent(l.reportVersionId);
    const [expS, sig] = dl.split(".");
    const exp = Number(expS);
    if (!exp || exp < Date.now() || !sig || !(Buffer.from(sig).length === Buffer.from(dlSig(l.id, exp)).length && timingSafeEqual(Buffer.from(sig), Buffer.from(dlSig(l.id, exp))))) throw new ForbiddenException({ code: "DOWNLOAD_TOKEN_INVALID" });
    await this.audit.record({ orgId: l.orgId, actorId: null, action: "report.public_download", entityType: "ReportVersion", entityId: l.reportVersionId });
    return this.storage.get(l.reportVersion.storageKey);
  }

  /** HMAC-authenticated Kiorly vault / Clinic import fetch (consent: a release record for that channel must exist). */
  /**
   * Scoped retrieval for an integration client (G-P0-01: events carry ids only; content is fetched here). Refused unless: for a clinic or nurse import, the order
   * was placed by THIS client when the order names one (another partner of the same lab gets 404, the same answer as an unknown id); the version was released on the client's channel;
   * the order STILL carries that channel's consent (a withdrawal after release stops later fetches: 403 CONSENT_REQUIRED); and the version is not revoked (410).
   */
  async integrationPdf(orgId: string, reportId: string, channel: "KIORLY_VAULT" | "KIORLY_CLINIC_IMPORT" | "KIORLY_NURSE_IMPORT", db: Db = this.prisma, clientId?: string): Promise<Buffer> {
    const rv = await db.reportVersion.findFirst({ where: { id: reportId, orgId }, include: { order: { select: { sourceClientId: true, consentShareChannels: true } }, verification: { select: { revokedAt: true } } } });
    if (!rv) throw new NotFoundException({ code: "REPORT_NOT_FOUND" });
    if (clientId && channel !== "KIORLY_VAULT" && rv.order.sourceClientId && rv.order.sourceClientId !== clientId) throw new NotFoundException({ code: "REPORT_NOT_FOUND" }); // the vault is governed by its own channel consent
    if (!(await db.releaseRecord.findFirst({ where: { reportVersionId: reportId, channel } }))) throw new ForbiddenException({ code: "CONSENT_REQUIRED" });
    if (!rv.order.consentShareChannels.includes(channel)) throw new ForbiddenException({ code: "CONSENT_REQUIRED" });
    if (rv.verification?.revokedAt) throw new HttpException({ code: "REPORT_REVOKED" }, 410);
    return this.storage.get(rv.storageKey);
  }
}
