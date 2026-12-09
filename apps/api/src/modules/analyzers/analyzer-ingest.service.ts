import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import type { AnalyzerMessageStatus, QcLevel } from "../../generated/prisma/client";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { QcService } from "../analysis-qc/qc.service";
import { ResultsService } from "../analysis-qc/results.service";
import { parseDeviceMessage } from "./device-message";
import { buildPoctAck } from "./file-parsers";
import { ParseError, buildHl7Ack, type AnalyzerProtocolName, type ParsedMessage, type ParsedObservation } from "./parsers";

/** Why an observation is queued for a person instead of being posted (Lab Device Gateway mapping checks). */
export type HoldReason = "UNKNOWN_SPECIMEN" | "AMBIGUOUS_SPECIMEN" | "UNKNOWN_TEST_CODE" | "UNIT_MISMATCH" | "OUTSIDE_MEASURING_RANGE";
/** How long one attempt owns an unprocessed message before a retry may take it over. */
const CLAIM_MS = 60_000;
const unitKey = (u: string | null | undefined) => (u ?? "").trim().toLowerCase().replace(/\s+/g, "");

/** The device acknowledgement for each protocol: HL7 ACK, ASTM ACK/NAK byte, POCT1-A ACK.R01; a file has none. */
export function deviceAck(protocol: AnalyzerProtocolName, raw: string, ok: boolean, text = ""): string {
  if (protocol === "HL7_V2") return buildHl7Ack(raw, ok, text);
  if (protocol === "ASTM_E1394") return ok ? "\x06" : "\x15";
  if (protocol === "POCT1A") return buildPoctAck(raw, ok);
  return "";
}

export interface IngestOutcome {
  messageId: string;
  status: AnalyzerMessageStatus;
  accepted: number;
  duplicates: number;
  errors: { specimen?: string; test?: string; code: string }[];
  /** ADR-081: a byte-identical message from this instrument was already processed; nothing was processed again. */
  duplicateMessage?: boolean;
  /** Observations whose specimen matched nothing; each is queued for a person (never dropped). */
  unmatched?: number;
  qcRuns: { runId: string; status: string; blockId: string | null }[];
  ack: string;
}

@Injectable()
export class AnalyzerIngestService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ResultsService) private readonly results: ResultsService,
    @Inject(QcService) private readonly qc: QcService,
  ) {}

  /** Bridge authentication: instrument id + API key (hash compared in constant time). Returns the instrument. */
  async authenticateInstrument(instrumentId: string, apiKey: string | undefined) {
    const inst = await this.prisma.instrument.findUnique({ where: { id: instrumentId } });
    if (!inst || !inst.active || !inst.apiKeyHash || !apiKey) throw new UnauthorizedException({ code: "INSTRUMENT_AUTH_FAILED" });
    const got = Buffer.from(createHash("sha256").update(apiKey).digest("hex"));
    const want = Buffer.from(inst.apiKeyHash);
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new UnauthorizedException({ code: "INSTRUMENT_AUTH_FAILED" });
    return inst;
  }

  /** Parses a raw analyzer message, stores it, posts results (or QC runs) and returns an ACK-able outcome. Same path for the simulator and real bridges. */
  async ingest(orgId: string, instrumentId: string, raw: string, protocolOverride?: AnalyzerProtocolName, via?: { gatewayId: string; idempotencyKey?: string }): Promise<IngestOutcome> {
    const inst = await this.prisma.instrument.findFirst({ where: { id: instrumentId, orgId, active: true } });
    if (!inst) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
    const protocol = protocolOverride ?? inst.protocol;
    if (!protocol) throw new ConflictException({ code: "INSTRUMENT_PROTOCOL_NOT_SET" });
    // ADR-081 message-level dedupe: the same bytes from the same instrument (or the gateway's own idempotency key) are acknowledged, counted and never processed twice
    const rawHash = createHash("sha256").update(raw).digest("hex");
    const prior = await this.prisma.analyzerMessage.findFirst({ where: { OR: [{ instrumentId, rawHash }, ...(via?.idempotencyKey ? [{ gatewayId: via.gatewayId, idempotencyKey: via.idempotencyKey }] : [])] } });
    let resume: typeof prior = null;
    if (prior) {
      if (prior.processedAt) return this.duplicateOutcome(prior, protocol, raw);
      // an earlier attempt stopped before finishing: take it over once its claim is stale; until then the device is told to send again
      const taken = await this.prisma.analyzerMessage.updateMany({ where: { id: prior.id, processedAt: null, OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(Date.now() - CLAIM_MS) } }] }, data: { claimedAt: new Date() } });
      if (!taken.count) return this.inProgressOutcome(prior, protocol, raw);
      resume = prior;
    }
    const outcome: IngestOutcome = { messageId: "", status: "PARSED", accepted: 0, duplicates: 0, errors: [], qcRuns: [], ack: "", unmatched: 0 };
    let parsed: ParsedMessage | null = null;
    let parseError: string | null = null;
    try {
      parsed = parseDeviceMessage(protocol, raw);
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      parseError = e.message;
    }
    let row = resume;
    if (!row) try {
      row = await this.prisma.analyzerMessage.create({ data: { orgId, instrumentId, protocol, raw, rawHash, gatewayId: via?.gatewayId, idempotencyKey: via?.idempotencyKey, status: parseError ? "FAILED" : "PARSED", error: parseError, claimedAt: new Date(), processedAt: parseError ? new Date() : null } });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
      const again = await this.prisma.analyzerMessage.findFirst({ where: { instrumentId, rawHash } });
      if (!again) throw e;
      return again.processedAt ? this.duplicateOutcome(again, protocol, raw) : this.inProgressOutcome(again, protocol, raw); // two identical messages raced: the loser is a duplicate
    }
    if (!row) throw new Error("analyzer message not stored");
    const messageId = row.id;
    outcome.messageId = row.id;
    if (!parsed) {
      outcome.status = "FAILED";
      outcome.errors.push({ code: "PARSE_ERROR" });
      outcome.ack = deviceAck(protocol, raw, false, "parse error");
      return outcome;
    }
    const analytes = await this.prisma.analyte.findMany({ where: { orgId } });
    // Lab Device Gateway: an instrument with active per-device mappings resolves its codes ONLY through them (exclusive), with the unit and measuring-range checks;
    // an instrument without mappings keeps the analyte-wide codes as before.
    const maps = await this.prisma.instrumentTestMapping.findMany({ where: { orgId, instrumentId, active: true } });
    const byCode = (c: string) => maps.length
      ? analytes.find((a) => a.id === maps.find((m) => m.deviceCode.toUpperCase() === c.toUpperCase())?.analyteId)
      : analytes.find((a) => a.code.toUpperCase() === c.toUpperCase() || a.analyzerCodes.some((x) => x.toUpperCase() === c.toUpperCase()));
    /** null = post it; otherwise the reason a person must look at it first. */
    const hold = (o: ParsedObservation): HoldReason | null => {
      if (!maps.length) return null;
      const m = maps.find((x) => x.deviceCode.toUpperCase() === o.testCode.toUpperCase());
      if (!m) return "UNKNOWN_TEST_CODE";
      if (m.expectedUnit && unitKey(o.unit) !== unitKey(m.expectedUnit)) return "UNIT_MISMATCH";
      if (o.value != null && ((m.measuringLow != null && o.value < Number(String(m.measuringLow))) || (m.measuringHigh != null && o.value > Number(String(m.measuringHigh))))) return "OUTSIDE_MEASURING_RANGE";
      return null;
    };
    const queue = async (barcode: string, o: ParsedObservation, reason: HoldReason) => {
      // a resumed message must not queue the same observation twice
      if (resume && (await this.prisma.unmatchedResult.findFirst({ where: { messageId, specimenBarcode: (barcode || "(none)").slice(0, 80), testCode: o.testCode.slice(0, 40) } }))) {
        outcome.unmatched = (outcome.unmatched ?? 0) + 1;
        return;
      }
      await this.prisma.unmatchedResult.create({ data: { orgId, instrumentId, messageId, specimenBarcode: (barcode || "(none)").slice(0, 80), testCode: o.testCode.slice(0, 40), valueNumeric: o.value ?? null, valueText: o.valueText ?? null, unit: o.unit ?? null, reason } });
      outcome.unmatched = (outcome.unmatched ?? 0) + 1;
    };

    for (const g of parsed.groups) {
      if (g.isQc) {
        for (const o of g.observations) {
          const a = byCode(o.testCode);
          if (!a || o.value === undefined) {
            outcome.errors.push({ test: o.testCode, code: a ? "QC_VALUE_NOT_NUMERIC" : "UNKNOWN_ANALYTE" });
            continue;
          }
          const mat = await this.prisma.qcMaterialLevel.findFirst({ where: { orgId, analyteId: a.id, ...(g.qc?.level ? { level: g.qc.level as QcLevel } : {}), ...(g.qc?.lot ? { materialLot: g.qc.lot } : {}) }, orderBy: { level: "asc" } });
          if (!mat) {
            outcome.errors.push({ test: o.testCode, code: "UNKNOWN_QC_MATERIAL" });
            continue;
          }
          if (resume && (await this.prisma.qcRun.findFirst({ where: { analyzerMessageId: messageId, materialId: mat.id, value: o.value } }))) {
            outcome.duplicates++;
            continue;
          }
          try {
            const r = await this.qc.submitRun({ orgId, staffId: `instrument:${instrumentId}` }, { instrumentId, materialId: mat.id, value: o.value, analyzerMessageId: messageId }); // evaluated in receipt order (analyzer clocks have 1 s resolution)
            outcome.qcRuns.push({ runId: r.run.id, status: r.run.status, blockId: r.blockId });
            outcome.accepted++;
          } catch (e) {
            outcome.errors.push({ test: o.testCode, code: errCode(e) });
          }
        }
        continue;
      }
      // barcodes are unique per branch, not per organisation: prefer the instrument's own branch, never guess between two other branches
      const hits = g.specimenId ? await this.prisma.specimen.findMany({ where: { orgId, barcode: g.specimenId }, take: 20 }) : [];
      const sp = hits.find((x) => x.labId === inst.labId) ?? (hits.length === 1 ? hits[0] : null);
      if (!sp) {
        const reason: HoldReason = hits.length > 1 ? "AMBIGUOUS_SPECIMEN" : "UNKNOWN_SPECIMEN";
        outcome.errors.push({ specimen: g.specimenId || "(none)", code: reason });
        for (const o of g.observations) {
          await queue(g.specimenId, o, reason);
        }
        continue;
      }
      for (const o of g.observations) {
        const held = hold(o);
        if (held) {
          outcome.errors.push({ specimen: sp.accessionNumber, test: o.testCode, code: held });
          await queue(sp.barcode, o, held); // never dropped: a person assigns (possibly to another analyte) or dismisses it, audited
          continue;
        }
        const a = byCode(o.testCode);
        if (!a) {
          outcome.errors.push({ specimen: sp.accessionNumber, test: o.testCode, code: "UNKNOWN_ANALYTE" });
          continue;
        }
        try {
          // through a Lab Device Gateway a result is always preliminary: a technologist validates it in the Lab (no auto-verification from device data alone)
          await this.results.enterFromAnalyzer(orgId, instrumentId, { specimenId: sp.id, analyteId: a.id, value: o.value, valueText: o.valueText, unit: o.unit, protocol, messageId, noAutoVerify: !!via });
          outcome.accepted++;
        } catch (e) {
          const code = errCode(e);
          if (code === "RESULT_EXISTS") outcome.duplicates++;
          else outcome.errors.push({ specimen: sp.accessionNumber, test: o.testCode, code });
        }
      }
    }
    outcome.status = outcome.errors.length === 0 ? "PARSED" : outcome.accepted > 0 || outcome.duplicates > 0 ? "PARTIAL" : "FAILED";
    await this.prisma.analyzerMessage.update({ where: { id: row.id }, data: { status: outcome.status, processedAt: new Date(), resultCount: outcome.accepted, error: outcome.errors.length ? JSON.stringify(outcome.errors.slice(0, 20)) : null } });
    await this.audit.record({ orgId, actorId: `instrument:${instrumentId}`, action: "analyzer.message", entityType: "AnalyzerMessage", entityId: messageId, meta: { status: outcome.status, accepted: outcome.accepted, errors: outcome.errors.length } });
    outcome.ack = deviceAck(protocol, raw, outcome.status !== "FAILED");
    return outcome;
  }

  /** The same bytes are being processed right now: negative acknowledgement, so the device keeps the message and sends it again. */
  private inProgressOutcome(prior: { id: string; status: AnalyzerMessageStatus }, protocol: AnalyzerProtocolName, raw: string): IngestOutcome {
    return { messageId: prior.id, status: prior.status, accepted: 0, duplicates: 0, errors: [{ code: "MESSAGE_IN_PROGRESS" }], qcRuns: [], duplicateMessage: true, ack: deviceAck(protocol, raw, false, "in progress, send again") };
  }

  /** The duplicate is counted before the device is answered (the count is never behind the acknowledgement); a failed count never fails the acknowledgement. */
  private async duplicateOutcome(prior: { id: string; status: AnalyzerMessageStatus; resultCount: number }, protocol: AnalyzerProtocolName, raw: string): Promise<IngestOutcome> {
    await this.prisma.analyzerMessage.update({ where: { id: prior.id }, data: { duplicateCount: { increment: 1 }, lastDuplicateAt: new Date() } }).catch(() => undefined);
    return { messageId: prior.id, status: prior.status, accepted: 0, duplicates: prior.resultCount, errors: [], qcRuns: [], duplicateMessage: true, ack: deviceAck(protocol, raw, prior.status !== "FAILED") };
  }

  // ---- unmatched specimen queue (ADR-081)
  listUnmatched(orgId: string, status: "OPEN" | "ASSIGNED" | "DISMISSED" = "OPEN") {
    return this.prisma.unmatchedResult.findMany({ where: { orgId, status }, orderBy: { createdAt: "asc" }, take: 500 });
  }

  /** A person assigns the observation to a specimen of this organisation; the normal result path then applies (specimen state, dual control, QC gate). Audited. */
  async assignUnmatched(u: AuthUser, id: string, specimenId: string, analyteId?: string) {
    const q = await this.prisma.unmatchedResult.findFirst({ where: { id, orgId: u.orgId } });
    if (!q) throw new NotFoundException({ code: "UNMATCHED_NOT_FOUND" });
    if (q.status !== "OPEN") throw new ConflictException({ code: "UNMATCHED_NOT_OPEN", status: q.status });
    const sp = await this.prisma.specimen.findFirst({ where: { id: specimenId, orgId: u.orgId } });
    if (!sp) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
    const msg = await this.prisma.analyzerMessage.findUniqueOrThrow({ where: { id: q.messageId } });
    // a person may name the analyte (an unknown device code, a unit or range hold); otherwise the instrument's mapping, else the analyte-wide codes
    const mapped = await this.prisma.instrumentTestMapping.findFirst({ where: { orgId: u.orgId, instrumentId: q.instrumentId, deviceCode: { equals: q.testCode, mode: "insensitive" }, active: true } });
    const a = analyteId
      ? await this.prisma.analyte.findFirst({ where: { id: analyteId, orgId: u.orgId } })
      : mapped ? await this.prisma.analyte.findFirst({ where: { id: mapped.analyteId, orgId: u.orgId } })
      : (await this.prisma.analyte.findMany({ where: { orgId: u.orgId } })).find((x) => x.code.toUpperCase() === q.testCode.toUpperCase() || x.analyzerCodes.some((c) => c.toUpperCase() === q.testCode.toUpperCase()));
    if (!a) throw new UnprocessableEntityException({ code: "UNKNOWN_ANALYTE" });
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.unmatchedResult.updateMany({ where: { id, status: "OPEN" }, data: { status: "ASSIGNED", assignedSpecimenId: sp.id, resolvedBy: u.staffId, resolvedAt: new Date() } });
      if (!claimed.count) throw new ConflictException({ code: "UNMATCHED_NOT_OPEN" });
      await this.results.enterFromAnalyzer(u.orgId, q.instrumentId, { specimenId: sp.id, analyteId: a.id, value: q.valueNumeric != null ? Number(q.valueNumeric) : undefined, valueText: q.valueText ?? undefined, unit: q.unit ?? undefined, protocol: msg.protocol, messageId: msg.id, noAutoVerify: !!msg.gatewayId }, tx);
    });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "analyzer.unmatched_assigned", entityType: "UnmatchedResult", entityId: id, meta: { specimenId: sp.id, barcodeAsSent: q.specimenBarcode, test: q.testCode, heldFor: q.reason, analyteId: a.id } });
    return { id, status: "ASSIGNED" as const, specimenId: sp.id };
  }

  async dismissUnmatched(u: AuthUser, id: string, reason: string) {
    const q = await this.prisma.unmatchedResult.findFirst({ where: { id, orgId: u.orgId } });
    if (!q) throw new NotFoundException({ code: "UNMATCHED_NOT_FOUND" });
    if (q.status !== "OPEN") throw new ConflictException({ code: "UNMATCHED_NOT_OPEN", status: q.status });
    const done = await this.prisma.unmatchedResult.updateMany({ where: { id, status: "OPEN" }, data: { status: "DISMISSED", resolvedBy: u.staffId, resolvedAt: new Date(), resolutionNote: reason.slice(0, 300) } });
    if (!done.count) throw new ConflictException({ code: "UNMATCHED_NOT_OPEN" });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "analyzer.unmatched_dismissed", entityType: "UnmatchedResult", entityId: id, meta: { reason: reason.slice(0, 300) } });
    return { id, status: "DISMISSED" as const };
  }

  listMessages(orgId: string, instrumentId?: string) {
    return this.prisma.analyzerMessage.findMany({ where: { orgId, ...(instrumentId ? { instrumentId } : {}) }, select: { id: true, instrumentId: true, protocol: true, status: true, resultCount: true, error: true, receivedAt: true, duplicateCount: true, gatewayId: true }, orderBy: { receivedAt: "desc" }, take: 100 });
  }

  /** For tests/diagnostics. */
  assertOrg(orgId: string, other: string) {
    if (orgId !== other) throw new ForbiddenException();
  }
}

function errCode(e: unknown): string {
  const r = (e as { response?: { code?: string } }).response;
  return r?.code ?? (e as Error).message ?? "ERROR";
}

