import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import type { LabSection, Prisma, Result, ResultSource } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { SIGNATORY_ROLES, signatoryLicenceExpired } from "../../auth/rbac";
import { CredentialsService } from "../credentials/credentials.service";
import { SafetyRulesService } from "../safety-rules/safety-rules.service";
import { AuditService } from "../../audit/audit.service";
import { MobilePushService } from "../../adapters/mobile-push.adapter";
import { ageInDays } from "../../common/age";
import { classifyResult, deltaPercent, isCriticalFlag } from "../../common/clinical-flags";
import { D, type Db } from "../../common/db";
import { OrderStatusService } from "../../common/order-status.service";
import { PrismaService } from "../../prisma/prisma.service";
import { CatalogueService } from "../catalogue/catalogue.service";
import { CriticalService } from "../critical/critical.service";
import { ANALYZABLE } from "../specimens";
import { INACTIVE_RESULT_STATUSES } from "../../common/result-status";
import { qcBlockers } from "./qc-gate";
import { InventoryService } from "../inventory/inventory.service";
import { evalFormula, formulaInputs } from "./formula";

export interface EnterInput {
  orderItemId: string;
  analyteId: string;
  instrumentId: string;
  value?: number;
  valueText?: string;
  unit?: string;
  /** Measured value is multiplied by this factor (dilution); the raw value is kept. */
  dilutionFactor?: number;
}

type PersistInput = EnterInput & {
  orgId: string; actor: string; source: ResultSource; analyzerMessageId?: string; supersedes?: string; correctionReason?: string;
  /** Calculated results inherit the QC run and instrument of their inputs. */
  qcRunId?: string | null; derivedFromIds?: string[];
  /** Lab Device Gateway: the result stays preliminary (ENTERED) for a technologist; auto-verification rules are not applied to it. */
  noAutoVerify?: boolean;
};

/** Result source per analyzer protocol. */
const SOURCE_OF: Record<"ASTM_E1394" | "HL7_V2" | "FILE_CSV" | "FILE_XML" | "POCT1A", ResultSource> = { ASTM_E1394: "ANALYZER_ASTM", HL7_V2: "ANALYZER_HL7", FILE_CSV: "ANALYZER_FILE", FILE_XML: "ANALYZER_FILE", POCT1A: "ANALYZER_POCT" };

/** Decimal columns -> JSON numbers for API responses. */
export function normalizeResult<T extends { valueNumeric?: unknown; refLow?: unknown; refHigh?: unknown; deltaPercent?: unknown; rawValue?: unknown; dilutionFactor?: unknown }>(r: T): T {
  const n = (v: unknown) => (v == null ? null : Number(String(v)));
  return { ...r, valueNumeric: n(r.valueNumeric), refLow: n(r.refLow), refHigh: n(r.refHigh), deltaPercent: n(r.deltaPercent), rawValue: n(r.rawValue), dilutionFactor: n(r.dilutionFactor) };
}

/** P2002 on the one-current-result-per-item-and-analyte index. */
const isDuplicateResult = (e: unknown) => (e as { code?: string }).code === "P2002" && JSON.stringify((e as { meta?: unknown }).meta ?? {}).match(/orderItemId|Result_one_current/) !== null;

const CURRENT = { status: { notIn: INACTIVE_RESULT_STATUSES } };

@Injectable()
export class ResultsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(CriticalService) private readonly critical: CriticalService,
    @Inject(OrderStatusService) private readonly orderStatus: OrderStatusService,
    @Inject(InventoryService) private readonly inventory: InventoryService,
    @Optional() @Inject(MobilePushService) private readonly mobilePush?: MobilePushService,
    @Optional() @Inject(SafetyRulesService) private readonly safety?: SafetyRulesService,
    @Optional() @Inject(CredentialsService) private readonly credentials?: CredentialsService,
  ) {}

  // ------------------------------------------------------------- entry
  /** KLQC01: manual entry. A second, different person must re-key the value (dual control) before technical validation. */
  async enterManual(u: AuthUser, b: EnterInput) {
    return this.persist(this.prisma, { orgId: u.orgId, actor: u.staffId, source: "MANUAL", ...b });
  }

  /** Analyzer-sourced result (called by the analyzer bridge). No dual control (machine-captured); still needs a processing specimen. */
  async enterFromAnalyzer(orgId: string, instrumentId: string, b: { specimenId: string; analyteId: string; value?: number; valueText?: string; unit?: string; protocol: keyof typeof SOURCE_OF; messageId: string; noAutoVerify?: boolean }, outer?: Prisma.TransactionClient) {
    const item = await (outer ?? this.prisma).orderItem.findFirst({ where: { specimenId: b.specimenId, order: { orgId }, test: { analytes: { some: { analyteId: b.analyteId } } }, status: { not: "CANCELLED" } } });
    if (!item) throw new UnprocessableEntityException({ code: "NO_ORDER_ITEM_FOR_ANALYTE" });
    const input: PersistInput = {
      orgId, actor: `instrument:${instrumentId}`, source: SOURCE_OF[b.protocol], orderItemId: item.id, analyteId: b.analyteId, instrumentId,
      value: b.value, valueText: b.valueText, unit: b.unit, analyzerMessageId: b.messageId, noAutoVerify: b.noAutoVerify,
    };
    return outer ? this.persistIn(outer, input) : this.persist(this.prisma, input);
  }

  private async persist(db: PrismaService, i: PersistInput): Promise<Result> {
    try {
      return await db.$transaction((tx) => this.persistIn(tx, i));
    } catch (e) {
      // two writers passed the check together: the unique index decides, the loser gets the same answer as a late one
      if (isDuplicateResult(e)) throw new ConflictException({ code: "RESULT_EXISTS", message: "a result already exists; use correction or reject + re-run" });
      throw e;
    }
  }

  private async persistIn(tx: Prisma.TransactionClient, i: PersistInput): Promise<Result> {
    if (i.value == null && !i.valueText) throw new BadRequestException({ code: "VALUE_REQUIRED" });
    if (i.value != null && !Number.isFinite(i.value)) throw new BadRequestException({ code: "VALUE_INVALID" });
    if (i.dilutionFactor != null && !(i.dilutionFactor > 0)) throw new BadRequestException({ code: "DILUTION_INVALID" });
    {
      const item = await tx.orderItem.findFirst({ where: { id: i.orderItemId, order: { orgId: i.orgId } }, include: { order: { include: { patient: true } }, test: { include: { analytes: true } } } });
      if (!item) throw new NotFoundException({ code: "ORDER_ITEM_NOT_FOUND" });
      if (!item.test.analytes.some((a) => a.analyteId === i.analyteId)) throw new BadRequestException({ code: "ANALYTE_NOT_IN_TEST" });
      if (!item.specimenId) throw new ConflictException({ code: "NO_SPECIMEN" });
      const sp = await tx.specimen.findUniqueOrThrow({ where: { id: item.specimenId } });
      if (!ANALYZABLE.includes(sp.status)) throw new ConflictException({ code: "SPECIMEN_NOT_PROCESSABLE", status: sp.status, message: "scan and start processing the specimen first (label match)" });
      const inst = await tx.instrument.findFirst({ where: { id: i.instrumentId, orgId: i.orgId, active: true } });
      if (!inst) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
      if (!i.supersedes && (await tx.result.findFirst({ where: { orderItemId: item.id, analyteId: i.analyteId, ...CURRENT } }))) {
        throw new ConflictException({ code: "RESULT_EXISTS", message: "a result already exists; use correction or reject + re-run" });
      }
      const analyte = await tx.analyte.findUniqueOrThrow({ where: { id: i.analyteId } });

      // semi-quantitative / choice / text results: the value must come from the allowed scale; flag from the normal set
      let textFlag: "NORMAL" | "ABNORMAL" | null = null;
      if (analyte.valueType === "CHOICE" || analyte.valueType === "SEMI_QUANT") {
        if (!i.valueText || !analyte.allowedValues.includes(i.valueText)) throw new UnprocessableEntityException({ code: "VALUE_NOT_ALLOWED", allowed: analyte.allowedValues });
        if (i.value != null) throw new BadRequestException({ code: "TEXT_VALUE_ONLY" });
      }
      if (analyte.valueType !== "NUMERIC" && analyte.normalValues.length && i.valueText) textFlag = analyte.normalValues.includes(i.valueText) ? "NORMAL" : "ABNORMAL";

      // rerun / dilution: a numeric entry for a pending rerun links back to the rejected first run; the dilution factor scales the measured value
      const rerun = await tx.rerunRequest.findFirst({ where: { orderItemId: item.id, analyteId: i.analyteId, status: "OPEN" }, orderBy: { createdAt: "desc" } });
      const factor = i.dilutionFactor ?? (rerun?.dilutionFactor ? D(rerun.dilutionFactor) : null);
      const rawValue = i.value != null && factor != null && factor !== 1 ? i.value : null;
      if (rawValue != null) i = { ...i, value: Math.round(rawValue * factor! * 1e5) / 1e5 };

      // reference interval + critical rule + flag
      const at = new Date();
      const patient = item.order.patient;
      const interval = await this.catalogue.resolveInterval(tx, i.orgId, i.analyteId, patient.sex, ageInDays(patient.dateOfBirth, at), at, patient.conditions, i.instrumentId);
      const rule = await tx.criticalRule.findFirst({ where: { orgId: i.orgId, analyteId: i.analyteId, active: true } });
      const low = interval?.low == null ? null : D(interval.low);
      const high = interval?.high == null ? null : D(interval.high);
      const flag = i.value != null ? classifyResult(i.value, { low, high }, rule ? { criticalLow: rule.criticalLow == null ? null : D(rule.criticalLow), criticalHigh: rule.criticalHigh == null ? null : D(rule.criticalHigh) } : null) : (textFlag ?? "NORMAL");

      // delta check vs the patient's prior validated/released result
      let dPct: number | null = null;
      let deltaFailed = false;
      if (i.value != null) {
        const prior = await tx.result.findFirst({
          where: { orgId: i.orgId, analyteId: i.analyteId, valueNumeric: { not: null }, status: { in: ["MEDICAL_VALIDATED", "RELEASED"] }, orderItem: { order: { patientId: item.order.patientId, id: { not: item.orderId } } } },
          orderBy: { enteredAt: "desc" },
        });
        const avr = await tx.autoVerificationRule.findUnique({ where: { orgId_analyteId: { orgId: i.orgId, analyteId: i.analyteId } } });
        // the look-back window limits how old a prior may be to count for the delta check
        const priorUsed = prior && avr?.deltaWindowDays != null && at.getTime() - prior.enteredAt.getTime() > avr.deltaWindowDays * 86_400_000 ? null : prior;
        dPct = deltaPercent(i.value, priorUsed?.valueNumeric == null ? null : D(priorUsed.valueNumeric));
        if (dPct != null && avr?.maxDeltaPercent != null && Math.abs(dPct) > D(avr.maxDeltaPercent)) deltaFailed = true;
        if (priorUsed?.valueNumeric != null && avr?.maxDeltaAbsolute != null && Math.abs(i.value - D(priorUsed.valueNumeric)) > D(avr.maxDeltaAbsolute)) deltaFailed = true;
      }

      // covering QC run: the latest run for this instrument/analyte (any level)
      const qc = i.qcRunId !== undefined ? (i.qcRunId ? await tx.qcRun.findUnique({ where: { id: i.qcRunId } }) : null) : await tx.qcRun.findFirst({ where: { instrumentId: i.instrumentId, material: { analyteId: i.analyteId } }, orderBy: { runAt: "desc" } });

      // ADR-082 analytical measurement range: the MEASURED value (before any dilution factor) must lie inside the method's reportable range
      let amrFlag: "BELOW_AMR" | "ABOVE_AMR" | null = null;
      if (i.value != null) {
        const range = await this.measuringRange(tx, i.orgId, i.analyteId, i.instrumentId, at);
        const measured = rawValue ?? i.value;
        if (range?.low != null && measured < D(range.low)) amrFlag = "BELOW_AMR";
        else if (range?.high != null && measured > D(range.high)) amrFlag = "ABOVE_AMR";
      }

      const row = await tx.result.create({
        data: {
          amrFlag, orgId: i.orgId, orderItemId: item.id, specimenId: sp.id, analyteId: i.analyteId, instrumentId: i.instrumentId, qcRunId: qc?.id ?? null, source: i.source,
          valueNumeric: i.value ?? null, valueText: i.valueText ?? null, unit: i.unit ?? analyte.unit, flag, referenceIntervalId: interval?.id ?? null,
          refLow: low, refHigh: high, deltaPercent: dPct, deltaCheckFailed: deltaFailed, enteredBy: i.actor, analyzerMessageId: i.analyzerMessageId,
          supersedesResultId: i.supersedes, correctionReason: i.correctionReason,
          rawValue, dilutionFactor: rawValue != null ? factor : null, derivedFromIds: i.derivedFromIds ?? [], rerunOfId: rerun?.originalResultId ?? null,
        },
      });
      if (rerun) await tx.rerunRequest.update({ where: { id: rerun.id }, data: { status: "DONE", newResultId: row.id, doneAt: new Date() } });
      await this.audit.record({ orgId: i.orgId, actorId: i.actor, action: "result.enter", entityType: "Result", entityId: row.id, meta: { source: i.source, flag, qcRunId: qc?.id ?? null } }, tx);
      if (isCriticalFlag(flag)) await this.critical.raise(tx, row, item.order);
      if (!i.noAutoVerify) await this.autoVerify(tx, row);
      // reagent consumption: once per order item run (first result) and once per rerun; FEFO; never blocks the bench
      if (i.source !== "CALCULATED" && !i.supersedes) await this.inventory.consumeForRun(tx, { orgId: i.orgId, labId: sp.labId, testId: item.testId, refType: "RUN", refId: rerun ? `rerun:${rerun.id}` : `item:${item.id}`, by: i.actor });
      if (i.source !== "CALCULATED") await this.recomputeDerived(tx, item.orderId, i.actor);
      await this.orderStatus.refreshItem(tx, item.id);
      await this.orderStatus.refreshOrder(tx, item.orderId);
      return tx.result.findUniqueOrThrow({ where: { id: row.id } });
    }
  }

  /** Structured (microbiology / histopathology) report result: no dual control, still needs processing specimen, QC cover and full validation. */
  async enterStructured(u: Pick<AuthUser, "orgId" | "staffId">, tx: Prisma.TransactionClient, b: { orderItemId: string; instrumentId: string; analyteId: string; valueText: string; flag?: "NORMAL" | "ABNORMAL"; critical?: boolean }) {
    const row = await this.persistIn(tx, { orgId: u.orgId, actor: u.staffId, source: "STRUCTURED", orderItemId: b.orderItemId, analyteId: b.analyteId, instrumentId: b.instrumentId, valueText: b.valueText });
    if (b.critical) {
      // e.g. a positive blood culture: a critical value with the same acknowledgement + escalation as any other (KLCRIT01)
      const r2 = await tx.result.update({ where: { id: row.id }, data: { flag: "CRITICAL_HIGH" } });
      const item = await tx.orderItem.findUniqueOrThrow({ where: { id: b.orderItemId }, include: { order: true } });
      await this.critical.raise(tx, r2, item.order);
      return r2;
    }
    return b.flag && row.flag !== b.flag ? tx.result.update({ where: { id: row.id }, data: { flag: b.flag } }) : row;
  }

  /**
   * Pathologist sign-out of a structured result: the authorised signatory is both the technical and the medical validator.
   * Still refused when QC cover is missing or blocked (safety.lab.qc_block).
   */
  async signOutStructured(u: AuthUser, tx: Prisma.TransactionClient, resultId: string) {
    this.assertSignatory(u);
    await this.credentials?.assertCapability(u.orgId, u.staffId, "result.medical_validate", tx);
    const r = await this.mustFind(tx, u.orgId, resultId);
    if (r.status !== "ENTERED") throw new ConflictException({ code: "ILLEGAL_RESULT_TRANSITION", from: r.status });
    await this.assertQc(tx, r);
    const now = new Date();
    const out = await tx.result.update({ where: { id: resultId }, data: { status: "MEDICAL_VALIDATED", techValidatedBy: u.staffId, techValidatedAt: now, medicalValidatedBy: u.staffId, medicalValidatedAt: now } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.signout_structured", entityType: "Result", entityId: resultId }, tx);
    await this.afterChange(tx, r);
    return out;
  }

  /**
   * Calculated tests: whenever an input result changes, derived analytes of the order are (re)computed from their formula.
   * A derived value is created only when every input has a current numeric result; recomputation replaces an unreleased derived value
   * (the old row is REJECTED so it needs full validation again). Never touches released results.
   */
  async recomputeDerived(tx: Prisma.TransactionClient, orderId: string, actor: string): Promise<void> {
    const items = await tx.orderItem.findMany({ where: { orderId, status: { not: "CANCELLED" } }, include: { order: { include: { patient: true } }, test: { include: { analytes: { include: { analyte: true } } } } } });
    const targets = items.flatMap((it) => it.test.analytes.filter((a) => a.analyte.formula).map((a) => ({ it, analyte: a.analyte })));
    if (!targets.length) return;
    const current = await tx.result.findMany({ where: { orderItem: { orderId }, ...CURRENT }, include: { analyte: { select: { code: true } } } });
    for (const { it, analyte } of targets) {
      const inputs = formulaInputs(analyte.formula!);
      const rows = inputs.map((c) => current.find((r) => r.analyte.code === c && r.valueNumeric != null && r.source !== "CALCULATED"));
      if (rows.some((r) => !r)) continue;
      const p = it.order.patient;
      const vars: Record<string, number> = { AGE: (ageInDays(p.dateOfBirth, new Date()) ?? 0) / 365.25, MALE: p.sex === "M" ? 1 : 0 };
      rows.forEach((r, n) => { vars[inputs[n]!] = D(r!.valueNumeric!); });
      const raw = evalFormula(analyte.formula!, vars);
      if (raw == null) continue;
      const value = Math.round(raw * 10 ** analyte.precision) / 10 ** analyte.precision;
      const existing = current.find((r) => r.analyteId === analyte.id);
      if (existing) {
        if (existing.source !== "CALCULATED" || existing.status === "RELEASED" || (existing.valueNumeric != null && D(existing.valueNumeric) === value)) continue;
        await tx.result.update({ where: { id: existing.id }, data: { status: "REJECTED", correctionReason: "recalculated: an input changed", techValidatedBy: null, techValidatedAt: null, medicalValidatedBy: null, medicalValidatedAt: null } });
      }
      const first = rows[0]!;
      if (!first.instrumentId) continue;
      try {
        await this.persistIn(tx, { orgId: it.order.orgId, actor, source: "CALCULATED", orderItemId: it.id, analyteId: analyte.id, instrumentId: first.instrumentId, value, qcRunId: first.qcRunId, derivedFromIds: rows.map((r) => r!.analyteId) });
      } catch (e) {
        // the derived analyte's own specimen may not be in processing yet: it is computed when that result arrives
        if (!(e instanceof ConflictException)) throw e;
      }
    }
  }

  /**
   * Rerun / dilution workflow: the (not yet released) result is sent back (REJECTED) and a RerunRequest tells the bench to repeat the test,
   * optionally on a dilution. The next entry for this analyte links to the first run and applies the factor to the measured value.
   * Released results are never rerun: use a correction.
   */
  async rerun(u: AuthUser, id: string, b: { reason: string; dilutionFactor?: number }) {
    if (b.reason.trim().length < 3) throw new BadRequestException({ code: "RERUN_REASON_REQUIRED" });
    if (b.dilutionFactor != null && !(b.dilutionFactor > 0)) throw new BadRequestException({ code: "DILUTION_INVALID" });
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.result.findFirst({ where: { id, orgId: u.orgId } });
      if (!r) throw new NotFoundException({ code: "RESULT_NOT_FOUND" });
      if (!["ENTERED", "TECH_VALIDATED", "MEDICAL_VALIDATED"].includes(r.status)) throw new ConflictException({ code: "RERUN_NOT_ALLOWED", status: r.status, message: "released results are corrected, not rerun" });
      if (r.source === "CALCULATED") throw new ConflictException({ code: "RERUN_INPUT_INSTEAD", message: "rerun an input analyte; calculated values follow" });
      await tx.result.update({ where: { id }, data: { status: "REJECTED", correctionReason: `rerun: ${b.reason}`, techValidatedBy: null, techValidatedAt: null, medicalValidatedBy: null, medicalValidatedAt: null, secondEntryBy: null } });
      const req = await tx.rerunRequest.create({ data: { orgId: u.orgId, orderItemId: r.orderItemId, analyteId: r.analyteId, originalResultId: id, reason: b.reason, dilutionFactor: b.dilutionFactor, requestedBy: u.staffId } });
      // calculated values built on the rejected input are no longer valid either
      const derived = await tx.result.findMany({ where: { orgId: u.orgId, orderItem: { orderId: (await tx.orderItem.findUniqueOrThrow({ where: { id: r.orderItemId } })).orderId }, derivedFromIds: { has: r.analyteId }, status: { in: ["ENTERED", "TECH_VALIDATED", "MEDICAL_VALIDATED"] } } });
      if (derived.length) await tx.result.updateMany({ where: { id: { in: derived.map((d) => d.id) } }, data: { status: "REJECTED", correctionReason: "input rerun", techValidatedBy: null, techValidatedAt: null, medicalValidatedBy: null, medicalValidatedAt: null } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.rerun", entityType: "Result", entityId: id, meta: { requestId: req.id, dilution: b.dilutionFactor ?? null, derivedRevoked: derived.length } }, tx);
      await this.afterChange(tx, r);
      return req;
    });
  }

  async listReruns(orgId: string, status?: "OPEN" | "DONE" | "CANCELLED") {
    const rows = await this.prisma.rerunRequest.findMany({ where: { orgId, ...(status ? { status } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
    const items = await this.prisma.orderItem.findMany({ where: { id: { in: rows.map((r) => r.orderItemId) } }, select: { id: true, order: { select: { id: true, orderNumber: true } }, test: { select: { code: true } } } });
    const analytes = await this.prisma.analyte.findMany({ where: { id: { in: rows.map((r) => r.analyteId) } }, select: { id: true, code: true } });
    return rows.map((r) => ({ ...r, dilutionFactor: r.dilutionFactor == null ? null : D(r.dilutionFactor), order: items.find((i) => i.id === r.orderItemId)?.order ?? null, test: items.find((i) => i.id === r.orderItemId)?.test.code ?? null, analyte: analytes.find((a) => a.id === r.analyteId)?.code ?? null }));
  }

  /** Amendment timeline of an order: report versions (with reasons) and every result correction (old -> new value). */
  async amendments(orgId: string, orderId: string) {
    if (!(await this.prisma.labOrder.findFirst({ where: { id: orderId, orgId }, select: { id: true } }))) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    const versions = await this.prisma.reportVersion.findMany({ where: { orgId, orderId }, orderBy: { version: "asc" }, select: { id: true, version: true, correctionReason: true, signedBy: true, signedAt: true, supersedesId: true, contentHash: true } });
    const corrections = await this.prisma.result.findMany({ where: { orgId, orderItem: { orderId }, supersedesResultId: { not: null } }, include: { analyte: { select: { code: true, nameEn: true, unit: true } } }, orderBy: { enteredAt: "asc" } });
    const olds = await this.prisma.result.findMany({ where: { id: { in: corrections.map((c) => c.supersedesResultId!) } } });
    return {
      versions,
      corrections: corrections.map((c) => {
        const o = olds.find((x) => x.id === c.supersedesResultId);
        return { resultId: c.id, analyte: c.analyte, reason: c.correctionReason, correctedBy: c.enteredBy, at: c.enteredAt, from: o ? { value: o.valueNumeric == null ? o.valueText : D(o.valueNumeric), flag: o.flag, releasedReportVersionId: o.releasedReportVersionId } : null, to: { value: c.valueNumeric == null ? c.valueText : D(c.valueNumeric), flag: c.flag, status: c.status, releasedReportVersionId: c.releasedReportVersionId } };
      }),
    };
  }

  /**
   * Auto-verification (KLQC01): analyzer results that are NORMAL, delta-clean and covered by a PASSING QC run with no open block
   * are technically validated by the system. It NEVER medically validates and NEVER releases.
   */
  private async autoVerify(tx: Prisma.TransactionClient, r: Result): Promise<void> {
    if (r.source === "MANUAL" || r.source === "STRUCTURED" || r.flag !== "NORMAL" || r.deltaCheckFailed || r.amrFlag || !r.qcRunId || !r.instrumentId) return;
    const rule = await tx.autoVerificationRule.findUnique({ where: { orgId_analyteId: { orgId: r.orgId, analyteId: r.analyteId } } });
    if (!rule?.enabled || !rule.approvedBy) return; // an enabled rule does nothing until a different signatory has approved exactly this version
    const run = await tx.qcRun.findUnique({ where: { id: r.qcRunId } });
    if (run?.status !== "PASS") return;
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: r.orgId } });
    if ((await qcBlockers(tx, r, tenant.qcValidityHours)).length) return;
    await tx.result.update({ where: { id: r.id }, data: { status: "TECH_VALIDATED", techValidatedBy: "system:auto-verify", techValidatedAt: new Date(), autoVerified: true } });
    await this.audit.record({ orgId: r.orgId, actorId: null, action: "result.auto_verified", entityType: "Result", entityId: r.id }, tx);
  }

  // ------------------------------------------------------ dual control
  async secondEntry(u: AuthUser, id: string, b: { value?: number; valueText?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.result.findFirst({ where: { id, orgId: u.orgId } });
      if (!r) throw new NotFoundException({ code: "RESULT_NOT_FOUND" });
      if (r.source !== "MANUAL") throw new BadRequestException({ code: "DUAL_CONTROL_MANUAL_ONLY" });
      if (r.status !== "ENTERED") throw new ConflictException({ code: "RESULT_NOT_ENTERED", status: r.status });
      if (r.secondEntryBy) throw new ConflictException({ code: "ALREADY_CONFIRMED" });
      if (r.enteredBy === u.staffId) throw new ForbiddenException({ code: "DUAL_CONTROL_SAME_USER", message: "a different person must confirm the entry" });
      const match = r.valueNumeric != null ? b.value != null && Math.abs(D(r.valueNumeric) - b.value) < 1e-9 : (b.valueText ?? "").trim() === (r.valueText ?? "").trim();
      if (!match) {
        await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.second_entry_mismatch", entityType: "Result", entityId: id });
        throw new UnprocessableEntityException({ code: "DUAL_ENTRY_MISMATCH", message: "re-keyed value does not match; verify against the source" });
      }
      const out = await tx.result.update({ where: { id }, data: { secondEntryBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.second_entry", entityType: "Result", entityId: id }, tx);
      return out;
    });
  }

  // -------------------------------------------------------- validation
  /** KLQC04 (technical validation). */
  async techValidate(u: AuthUser, id: string, b: { deltaAcknowledged?: boolean; note?: string } = {}) {
    await this.credentials?.assertCapability(u.orgId, u.staffId, "result.technical_validate"); // OB-27 (lab.credential_register): a valid lab-scientist registration or licence
    return this.prisma.$transaction(async (tx) => {
      const r = await this.mustFind(tx, u.orgId, id);
      if (r.status !== "ENTERED") throw new ConflictException({ code: "ILLEGAL_RESULT_TRANSITION", from: r.status });
      if (r.source === "MANUAL" && !r.secondEntryBy) throw new ConflictException({ code: "DUAL_CONTROL_REQUIRED" });
      this.assertWithinMeasuringRange(r);
      if (r.deltaCheckFailed && !(b.deltaAcknowledged && (b.note ?? "").trim().length >= 5)) throw new ConflictException({ code: "DELTA_CHECK_ACK_REQUIRED", deltaPercent: r.deltaPercent == null ? null : D(r.deltaPercent) });
      await this.assertQc(tx, r);
      await tx.result.update({ where: { id }, data: { status: "TECH_VALIDATED", techValidatedBy: u.staffId, techValidatedAt: new Date() } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.tech_validate", entityType: "Result", entityId: id, meta: { deltaAcknowledged: Boolean(b.deltaAcknowledged) } }, tx);
      await this.afterChange(tx, r);
      await this.notifyAwaitingValidation(tx, u.orgId, r.orderItemId);
      return tx.result.findUniqueOrThrow({ where: { id } });
    });
  }

  /** Kiorly (mock push): once every current result of the order is technically validated, tell the signatories it awaits sign-off. Informational, never throws. */
  private async notifyAwaitingValidation(tx: Prisma.TransactionClient, orgId: string, orderItemId: string) {
    try {
      const item = await tx.orderItem.findUnique({ where: { id: orderItemId }, select: { orderId: true, order: { select: { orderNumber: true } } } });
      if (!item) return;
      const pending = await tx.result.count({ where: { orgId, status: "ENTERED", orderItem: { orderId: item.orderId } } });
      if (pending > 0) return;
      await this.mobilePush?.notifyRoles(orgId, ["AUTHORIZED_SIGNATORY", "LAB_DIRECTOR"], "RESULT_AWAITING_VALIDATION", { orderNumber: item.order.orderNumber ?? item.orderId }, { relatedType: "LabOrder", relatedId: item.orderId, deepLink: `kiorlyteam://lab/validation/${item.orderId}` }, tx);
    } catch { /* informational */ }
  }

  /** KLQC04 (medical validation): only an authorised signatory with a recorded licence number. */
  async medicalValidate(u: AuthUser, id: string) {
    this.assertSignatory(u);
    await this.credentials?.assertCapability(u.orgId, u.staffId, "result.medical_validate"); // OB-27: a valid, verified licence in the register
    return this.prisma.$transaction(async (tx) => {
      const r = await this.mustFind(tx, u.orgId, id);
      if (r.status !== "TECH_VALIDATED") throw new ConflictException({ code: "TECH_VALIDATION_REQUIRED", from: r.status });
      this.assertWithinMeasuringRange(r);
      await this.assertQc(tx, r);
      await tx.result.update({ where: { id }, data: { status: "MEDICAL_VALIDATED", medicalValidatedBy: u.staffId, medicalValidatedAt: new Date() } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.medical_validate", entityType: "Result", entityId: id }, tx);
      await this.afterChange(tx, r);
      return tx.result.findUniqueOrThrow({ where: { id } });
    });
  }

  assertSignatory(u: AuthUser) {
    if (!SIGNATORY_ROLES.includes(u.role) || !u.signatoryLicenceNo || signatoryLicenceExpired(u)) throw new ForbiddenException({ code: "NOT_AUTHORIZED_SIGNATORY", message: "authorised signatory with a recorded licence number required" });
  }

  /** Medically validates every TECH_VALIDATED result of an order; reports failures per result instead of aborting. */
  async medicalValidateOrder(u: AuthUser, orderId: string) {
    this.assertSignatory(u);
    await this.credentials?.assertCapability(u.orgId, u.staffId, "result.medical_validate");
    const rs = await this.prisma.result.findMany({ where: { orgId: u.orgId, orderItem: { orderId }, status: "TECH_VALIDATED" }, select: { id: true } });
    const out: { id: string; ok: boolean; code?: string }[] = [];
    for (const r of rs) {
      try {
        await this.medicalValidate(u, r.id);
        out.push({ id: r.id, ok: true });
      } catch (e) {
        out.push({ id: r.id, ok: false, code: (e as { response?: { code?: string } }).response?.code ?? "ERROR" });
      }
    }
    return out;
  }

  private async mustFind(tx: Db, orgId: string, id: string) {
    const r = await tx.result.findFirst({ where: { id, orgId } });
    if (!r) throw new NotFoundException({ code: "RESULT_NOT_FOUND" });
    return r;
  }

  /** ADR-082: a value measured outside the analytical measurement range is never validated as a number; rerun with a dilution (above) or a concentration step (below). */
  private assertWithinMeasuringRange(r: Result) {
    if (r.amrFlag) throw new ConflictException({ code: "OUTSIDE_MEASURING_RANGE", amr: r.amrFlag, message: "the measured value is outside the method's measuring range: rerun (dilute or concentrate) before validation" });
  }

  /** The range that applies now: instrument-specific before general, newest version. */
  private async measuringRange(db: Db, orgId: string, analyteId: string, instrumentId: string, at: Date) {
    const rows = await db.analyticalRange.findMany({ where: { orgId, analyteId, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }], AND: [{ OR: [{ instrumentId: null }, { instrumentId }] }] } });
    rows.sort((a, b) => Number(b.instrumentId != null) - Number(a.instrumentId != null) || b.version - a.version);
    return rows[0] ?? null;
  }

  async listMeasuringRanges(orgId: string, analyteId: string) {
    return (await this.prisma.analyticalRange.findMany({ where: { orgId, analyteId }, orderBy: [{ effectiveFrom: "desc" }] })).map((r) => ({ ...r, low: r.low == null ? null : D(r.low), high: r.high == null ? null : D(r.high) }));
  }

  /** A new version closes the previous one for the same analyte and instrument scope (history is kept). */
  async setMeasuringRange(u: AuthUser, analyteId: string, b: { instrumentId?: string | null; low?: number | null; high?: number | null; unit?: string; source?: string }) {
    if (b.low == null && b.high == null) throw new BadRequestException({ code: "RANGE_LIMIT_REQUIRED" });
    if (b.low != null && b.high != null && b.low >= b.high) throw new BadRequestException({ code: "RANGE_INVALID" });
    if (!(await this.prisma.analyte.findFirst({ where: { id: analyteId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "ANALYTE_NOT_FOUND" });
    const instrumentId = b.instrumentId ?? null;
    if (instrumentId && !(await this.prisma.instrument.findFirst({ where: { id: instrumentId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
    return this.prisma.$transaction(async (tx) => {
      const cur = await tx.analyticalRange.findFirst({ where: { orgId: u.orgId, analyteId, instrumentId, effectiveTo: null }, orderBy: { version: "desc" } });
      const now = new Date();
      if (cur) await tx.analyticalRange.update({ where: { id: cur.id }, data: { effectiveTo: now } });
      const row = await tx.analyticalRange.create({ data: { orgId: u.orgId, analyteId, instrumentId, low: b.low ?? null, high: b.high ?? null, unit: b.unit, source: b.source, version: (cur?.version ?? 0) + 1, effectiveFrom: now, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "analytical_range.version", entityType: "AnalyticalRange", entityId: row.id, meta: { analyteId, instrumentId, version: row.version } }, tx);
      return row;
    });
  }

  /**
   * ADR-082 ENTERED_IN_ERROR: the result should never have been recorded for this patient or specimen. Authorised signatory, closed reason code plus a note (kept on the row,
   * never in the audit meta). A RELEASED result can be marked only after its report version was revoked (the report that carried it must not stay valid). The row stays;
   * it is no longer the current result, never appears on a report and the order item can be entered again.
   */
  async markEnteredInError(u: AuthUser, id: string, b: { code: "WRONG_PATIENT" | "WRONG_SPECIMEN" | "WRONG_TEST" | "DEVICE_ERROR" | "OTHER"; note: string }) {
    this.assertSignatory(u);
    const note = b.note.trim();
    if (note.length < 10 || note.length > 300) throw new BadRequestException({ code: "ERROR_NOTE_REQUIRED", message: "a note of 10 to 300 characters is required" });
    return this.prisma.$transaction(async (tx) => {
      const r = await this.mustFind(tx, u.orgId, id);
      if (INACTIVE_RESULT_STATUSES.includes(r.status)) throw new ConflictException({ code: "RESULT_NOT_CURRENT", status: r.status });
      if (r.status === "RELEASED") {
        const ver = r.releasedReportVersionId ? await tx.reportVerification.findUnique({ where: { reportVersionId: r.releasedReportVersionId } }) : null;
        if (!ver?.revokedAt) throw new ConflictException({ code: "REPORT_MUST_BE_REVOKED_FIRST", reportVersionId: r.releasedReportVersionId, message: "revoke the report version that carried this result, then mark it entered in error" });
      }
      await tx.result.update({ where: { id }, data: { status: "ENTERED_IN_ERROR", enteredInErrorCode: b.code, enteredInErrorBy: u.staffId, enteredInErrorAt: new Date(), enteredInErrorNote: note } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.entered_in_error", entityType: "Result", entityId: id, meta: { code: b.code, from: r.status } }, tx);
      await this.afterChange(tx, r);
      return tx.result.findUniqueOrThrow({ where: { id } });
    });
  }

  private async assertQc(tx: Db, r: Result) {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: r.orgId } });
    const blockers = await qcBlockers(tx, r, tenant.qcValidityHours);
    if (blockers.length) throw new ConflictException({ code: blockers.includes("QC_BLOCK_OPEN") ? "QC_BLOCK_OPEN" : "QC_NOT_ACCEPTABLE", blockers });
  }

  private async afterChange(tx: Prisma.TransactionClient, r: Result) {
    await this.orderStatus.refreshItem(tx, r.orderItemId);
    const item = await tx.orderItem.findUniqueOrThrow({ where: { id: r.orderItemId } });
    await this.orderStatus.refreshOrder(tx, item.orderId);
  }

  // --------------------------------------------------------- correction
  /** KLQC05: a released result is never edited — a correction creates a new result row (the old one becomes CORRECTED) that needs full re-validation. */
  async correct(u: AuthUser, id: string, b: { value?: number; valueText?: string; reason: string }) {
    if (b.reason.trim().length < 5) throw new BadRequestException({ code: "CORRECTION_REASON_REQUIRED" });
    const old = await this.prisma.result.findFirst({ where: { id, orgId: u.orgId } });
    if (!old) throw new NotFoundException({ code: "RESULT_NOT_FOUND" });
    if (old.status !== "RELEASED") throw new ConflictException({ code: "ONLY_RELEASED_CAN_BE_CORRECTED", from: old.status });
    if (!old.instrumentId) throw new ConflictException({ code: "INSTRUMENT_MISSING" });
    return this.prisma.$transaction(async (tx) => {
      const sp = await tx.specimen.findUniqueOrThrow({ where: { id: old.specimenId } });
      // the correction is keyed on a specimen still in the lab; re-open it for entry if it was stored
      if (!ANALYZABLE.includes(sp.status)) {
        if (sp.status !== "STORED") throw new ConflictException({ code: "SPECIMEN_NOT_AVAILABLE_FOR_CORRECTION", status: sp.status });
        await tx.specimen.update({ where: { id: sp.id }, data: { status: "PROCESSING" } });
        await tx.custodyEvent.create({ data: { orgId: u.orgId, specimenId: sp.id, type: "PROCESSING_STARTED", actorId: u.staffId, note: "re-opened for correction" } });
      }
      // retire the old value first: the database allows only one current result per order item and analyte; the status guard stops two parallel corrections
      const retired = await tx.result.updateMany({ where: { id, status: "RELEASED" }, data: { status: "CORRECTED" } });
      if (!retired.count) throw new ConflictException({ code: "ONLY_RELEASED_CAN_BE_CORRECTED" });
      const row = await this.persistIn(tx, { orgId: u.orgId, actor: u.staffId, source: "MANUAL", orderItemId: old.orderItemId, analyteId: old.analyteId, instrumentId: old.instrumentId!, value: b.value, valueText: b.valueText, unit: old.unit ?? undefined, supersedes: old.id, correctionReason: b.reason });
      await this.orderStatus.refreshItem(tx, old.orderItemId);
      const item = await tx.orderItem.findUniqueOrThrow({ where: { id: old.orderItemId } });
      await this.orderStatus.refreshOrder(tx, item.orderId);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "result.correct", entityType: "Result", entityId: row.id, meta: { supersedes: old.id } }, tx);
      return row;
    });
  }

  // ------------------------------------------------------------- reads
  async forOrder(orgId: string, orderId: string) {
    if (!(await this.prisma.labOrder.findFirst({ where: { id: orderId, orgId }, select: { id: true } }))) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    const rs = await this.prisma.result.findMany({
      where: { orgId, orderItem: { orderId } }, include: { analyte: true, orderItem: { include: { test: { select: { code: true, nameEn: true, nameAr: true } } } }, specimen: { select: { accessionNumber: true } }, instrument: { select: { name: true } }, criticalAlerts: { select: { id: true, status: true } } },
      orderBy: [{ enteredAt: "asc" }],
    });
    return rs.map((r) => ({ ...r, valueNumeric: r.valueNumeric == null ? null : D(r.valueNumeric), refLow: r.refLow == null ? null : D(r.refLow), refHigh: r.refHigh == null ? null : D(r.refHigh), deltaPercent: r.deltaPercent == null ? null : D(r.deltaPercent) }));
  }

  /** Technologist worklist: specimens in processing with their expected analytes and entered results. */
  async worklist(orgId: string, labIds: string[], status: "PROCESSING" | "RECEIVED" = "PROCESSING", f: { section?: LabSection; instrumentId?: string; priority?: string; specimenId?: string } = {}) {
    let sections: LabSection[] | undefined = f.section ? [f.section] : undefined;
    if (f.instrumentId) {
      const inst = await this.prisma.instrument.findFirst({ where: { id: f.instrumentId, orgId }, select: { sections: true } });
      if (!inst) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
      if (inst.sections.length) sections = sections ? sections.filter((x) => inst.sections.includes(x)) : inst.sections;
    }
    const specimens = await this.prisma.specimen.findMany({
      where: { orgId, status, ...(labIds.length ? { labId: { in: labIds } } : {}), ...(f.priority ? { order: { priority: f.priority } } : {}), ...(f.specimenId ? { id: f.specimenId } : {}) },
      include: { order: { select: { id: true, orderNumber: true, priority: true, patient: { select: { fullName: true, sex: true, dateOfBirth: true } } } } }, orderBy: { createdAt: "asc" }, take: 200,
    });
    const items = await this.prisma.orderItem.findMany({
      where: { specimenId: { in: specimens.map((s) => s.id) }, status: { not: "CANCELLED" } },
      include: { test: { include: { analytes: { include: { analyte: true }, orderBy: { position: "asc" } } } }, results: { where: CURRENT } },
    });
    const inSection = (i: (typeof items)[number]) => !sections || sections.includes(i.test.section);
    return specimens.filter((s) => !sections || items.some((i) => i.specimenId === s.id && inSection(i))).map((s) => ({ ...s, items: items.filter((i) => i.specimenId === s.id && inSection(i)).map((i) => ({ id: i.id, status: i.status, test: { code: i.test.code, nameEn: i.test.nameEn, section: i.test.section }, analytes: i.test.analytes.map((a) => ({ id: a.analyteId, code: a.analyte.code, nameEn: a.analyte.nameEn, nameAr: a.analyte.nameAr, unit: a.analyte.unit, valueType: a.analyte.valueType, allowedValues: a.analyte.allowedValues, calculated: Boolean(a.analyte.formula) })), results: i.results.map((r) => ({ id: r.id, analyteId: r.analyteId, status: r.status, flag: r.flag, valueNumeric: r.valueNumeric == null ? null : D(r.valueNumeric), valueText: r.valueText, secondEntryBy: r.secondEntryBy, deltaCheckFailed: r.deltaCheckFailed, autoVerified: r.autoVerified, source: r.source })) })) }));
  }

  /** Validation queue: results awaiting technical (ENTERED) or medical (TECH_VALIDATED) validation. */
  async validationQueue(orgId: string, stage: "tech" | "medical") {
    const rs = await this.prisma.result.findMany({
      where: { orgId, status: stage === "tech" ? "ENTERED" : "TECH_VALIDATED" },
      include: { analyte: { select: { code: true, nameEn: true, unit: true } }, orderItem: { include: { order: { select: { id: true, orderNumber: true, patient: { select: { fullName: true, sex: true } } } } } }, specimen: { select: { accessionNumber: true } } },
      orderBy: { enteredAt: "asc" }, take: 300,
    });
    return rs.map((r) => ({ ...r, valueNumeric: r.valueNumeric == null ? null : D(r.valueNumeric), refLow: r.refLow == null ? null : D(r.refLow), refHigh: r.refHigh == null ? null : D(r.refHigh), deltaPercent: r.deltaPercent == null ? null : D(r.deltaPercent) }));
  }

  // ------------------------------------------------- auto-verify config
  listAutoVerification(orgId: string) {
    return this.prisma.autoVerificationRule.findMany({ where: { orgId }, include: { analyte: { select: { code: true, nameEn: true } } } });
  }
  async setAutoVerification(u: AuthUser, analyteId: string, b: { enabled: boolean; maxDeltaPercent?: number | null; requireNormal?: boolean; maxDeltaAbsolute?: number | null; deltaWindowDays?: number | null }) {
    if (!(await this.prisma.analyte.findFirst({ where: { id: analyteId, orgId: u.orgId } }))) throw new NotFoundException({ code: "ANALYTE_NOT_FOUND" });
    await this.safety?.assertDirectChangeAllowed(u.orgId, "DELTA_CHECK", analyteId, { maxDeltaPercent: b.maxDeltaPercent, maxDeltaAbsolute: b.maxDeltaAbsolute, deltaWindowDays: b.deltaWindowDays }); // E22
    const data = { enabled: b.enabled, maxDeltaPercent: b.maxDeltaPercent ?? null, requireNormal: b.requireNormal ?? true, maxDeltaAbsolute: b.maxDeltaAbsolute ?? null, deltaWindowDays: b.deltaWindowDays ?? null };
    // a change to anything that decides what gets auto-verified withdraws the approval
    const prev = await this.prisma.autoVerificationRule.findUnique({ where: { orgId_analyteId: { orgId: u.orgId, analyteId } } });
    const n = (v: unknown) => (v == null ? null : Number(String(v)));
    const same = !!prev && prev.enabled === data.enabled && prev.requireNormal === data.requireNormal && n(prev.maxDeltaPercent) === data.maxDeltaPercent && n(prev.maxDeltaAbsolute) === data.maxDeltaAbsolute && prev.deltaWindowDays === data.deltaWindowDays;
    const stamp = same ? {} : { requestedBy: u.staffId, approvedBy: null, approvedAt: null };
    const row = await this.prisma.autoVerificationRule.upsert({ where: { orgId_analyteId: { orgId: u.orgId, analyteId } }, create: { orgId: u.orgId, analyteId, ...data, requestedBy: u.staffId }, update: { ...data, ...stamp } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "auto_verification.set", entityType: "AutoVerificationRule", entityId: row.id, meta: { enabled: b.enabled } });
    return row;
  }

  /** Professional approval of an enabled auto-verification rule: a signatory with a current licence who did not request it. */
  async approveAutoVerification(u: AuthUser, analyteId: string) {
    this.assertSignatory(u);
    await this.credentials?.assertCapability(u.orgId, u.staffId, "result.medical_validate");
    const rule = await this.prisma.autoVerificationRule.findUnique({ where: { orgId_analyteId: { orgId: u.orgId, analyteId } } });
    if (!rule) throw new NotFoundException({ code: "AUTO_VERIFICATION_RULE_NOT_FOUND" });
    if (!rule.enabled) throw new ConflictException({ code: "AUTO_VERIFICATION_NOT_ENABLED" });
    if (rule.requestedBy === u.staffId) throw new ForbiddenException({ code: "AUTHOR_CANNOT_APPROVE" });
    const done = await this.prisma.autoVerificationRule.updateMany({ where: { id: rule.id, enabled: true, approvedBy: null, requestedBy: rule.requestedBy, maxDeltaPercent: rule.maxDeltaPercent, maxDeltaAbsolute: rule.maxDeltaAbsolute, deltaWindowDays: rule.deltaWindowDays, requireNormal: rule.requireNormal }, data: { approvedBy: u.staffId, approvedAt: new Date() } });
    if (!done.count) throw new ConflictException({ code: "AUTO_VERIFICATION_ALREADY_DECIDED" });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "auto_verification.approved", entityType: "AutoVerificationRule", entityId: rule.id, meta: { requestedBy: rule.requestedBy } });
    return this.prisma.autoVerificationRule.findUniqueOrThrow({ where: { id: rule.id } });
  }
}
