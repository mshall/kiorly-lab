import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import type { AnalyzerMessageStatus, QcLevel } from "../../generated/prisma/client";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { QcService } from "../analysis-qc/qc.service";
import { ResultsService } from "../analysis-qc/results.service";
import { ParseError, buildHl7Ack, parseAnalyzerMessage, type ParsedMessage } from "./parsers";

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
  async ingest(orgId: string, instrumentId: string, raw: string, protocolOverride?: "ASTM_E1394" | "HL7_V2", via?: { gatewayId: string; idempotencyKey?: string }): Promise<IngestOutcome> {
    const inst = await this.prisma.instrument.findFirst({ where: { id: instrumentId, orgId, active: true } });
    if (!inst) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
    const protocol = protocolOverride ?? inst.protocol;
    if (!protocol) throw new ConflictException({ code: "INSTRUMENT_PROTOCOL_NOT_SET" });
    // ADR-081 message-level dedupe: the same bytes from the same instrument (or the gateway's own idempotency key) are acknowledged, counted and never processed twice
    const rawHash = createHash("sha256").update(raw).digest("hex");
    const prior = await this.prisma.analyzerMessage.findFirst({ where: { OR: [{ instrumentId, rawHash }, ...(via?.idempotencyKey ? [{ gatewayId: via.gatewayId, idempotencyKey: via.idempotencyKey }] : [])] } });
    if (prior) return this.duplicateOutcome(prior, protocol, raw);
    const outcome: IngestOutcome = { messageId: "", status: "PARSED", accepted: 0, duplicates: 0, errors: [], qcRuns: [], ack: "", unmatched: 0 };
    let parsed: ParsedMessage | null = null;
    let parseError: string | null = null;
    try {
      parsed = parseAnalyzerMessage(protocol, raw);
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      parseError = e.message;
    }
    let row;
    try {
      row = await this.prisma.analyzerMessage.create({ data: { orgId, instrumentId, protocol, raw, rawHash, gatewayId: via?.gatewayId, idempotencyKey: via?.idempotencyKey, status: parseError ? "FAILED" : "PARSED", error: parseError } });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
      const again = await this.prisma.analyzerMessage.findFirst({ where: { instrumentId, rawHash } });
      if (!again) throw e;
      return this.duplicateOutcome(again, protocol, raw); // two identical messages raced: the loser is a duplicate
    }
    outcome.messageId = row.id;
    if (!parsed) {
      outcome.status = "FAILED";
      outcome.errors.push({ code: "PARSE_ERROR" });
      outcome.ack = protocol === "HL7_V2" ? buildHl7Ack(raw, false, "parse error") : "\x15";
      return outcome;
    }
    const analytes = await this.prisma.analyte.findMany({ where: { orgId } });
    const byCode = (c: string) => analytes.find((a) => a.code.toUpperCase() === c.toUpperCase() || a.analyzerCodes.some((x) => x.toUpperCase() === c.toUpperCase()));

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
          try {
            const r = await this.qc.submitRun({ orgId, staffId: `instrument:${instrumentId}` }, { instrumentId, materialId: mat.id, value: o.value }); // evaluated in receipt order (analyzer clocks have 1 s resolution)
            outcome.qcRuns.push({ runId: r.run.id, status: r.run.status, blockId: r.blockId });
            outcome.accepted++;
          } catch (e) {
            outcome.errors.push({ test: o.testCode, code: errCode(e) });
          }
        }
        continue;
      }
      const sp = g.specimenId ? await this.prisma.specimen.findFirst({ where: { orgId, barcode: g.specimenId } }) : null;
      if (!sp) {
        outcome.errors.push({ specimen: g.specimenId || "(none)", code: "UNKNOWN_SPECIMEN" });
        for (const o of g.observations) {
          await this.prisma.unmatchedResult.create({ data: { orgId, instrumentId, messageId: row.id, specimenBarcode: (g.specimenId || "(none)").slice(0, 80), testCode: o.testCode.slice(0, 40), valueNumeric: o.value ?? null, valueText: o.valueText ?? null, unit: o.unit ?? null } });
          outcome.unmatched = (outcome.unmatched ?? 0) + 1;
        }
        continue;
      }
      for (const o of g.observations) {
        const a = byCode(o.testCode);
        if (!a) {
          outcome.errors.push({ specimen: sp.accessionNumber, test: o.testCode, code: "UNKNOWN_ANALYTE" });
          continue;
        }
        try {
          await this.results.enterFromAnalyzer(orgId, instrumentId, { specimenId: sp.id, analyteId: a.id, value: o.value, valueText: o.valueText, unit: o.unit, protocol, messageId: row.id });
          outcome.accepted++;
        } catch (e) {
          const code = errCode(e);
          if (code === "RESULT_EXISTS") outcome.duplicates++;
          else outcome.errors.push({ specimen: sp.accessionNumber, test: o.testCode, code });
        }
      }
    }
    outcome.status = outcome.errors.length === 0 ? "PARSED" : outcome.accepted > 0 || outcome.duplicates > 0 ? "PARTIAL" : "FAILED";
    await this.prisma.analyzerMessage.update({ where: { id: row.id }, data: { status: outcome.status, resultCount: outcome.accepted, error: outcome.errors.length ? JSON.stringify(outcome.errors.slice(0, 20)) : null } });
    await this.audit.record({ orgId, actorId: `instrument:${instrumentId}`, action: "analyzer.message", entityType: "AnalyzerMessage", entityId: row.id, meta: { status: outcome.status, accepted: outcome.accepted, errors: outcome.errors.length } });
    outcome.ack = protocol === "HL7_V2" ? buildHl7Ack(raw, outcome.status !== "FAILED") : outcome.status === "FAILED" ? "\x15" : "\x06";
    return outcome;
  }

  private duplicateOutcome(prior: { id: string; status: AnalyzerMessageStatus; resultCount: number }, protocol: "ASTM_E1394" | "HL7_V2", raw: string): IngestOutcome {
    void this.prisma.analyzerMessage.update({ where: { id: prior.id }, data: { duplicateCount: { increment: 1 }, lastDuplicateAt: new Date() } }).catch(() => undefined);
    return { messageId: prior.id, status: prior.status, accepted: 0, duplicates: prior.resultCount, errors: [], qcRuns: [], duplicateMessage: true, ack: protocol === "HL7_V2" ? buildHl7Ack(raw, prior.status !== "FAILED") : prior.status === "FAILED" ? "\x15" : "\x06" };
  }

  // ---- unmatched specimen queue (ADR-081)
  listUnmatched(orgId: string, status: "OPEN" | "ASSIGNED" | "DISMISSED" = "OPEN") {
    return this.prisma.unmatchedResult.findMany({ where: { orgId, status }, orderBy: { createdAt: "asc" }, take: 500 });
  }

  /** A person assigns the observation to a specimen of this organisation; the normal result path then applies (specimen state, dual control, QC gate). Audited. */
  async assignUnmatched(u: AuthUser, id: string, specimenId: string) {
    const q = await this.prisma.unmatchedResult.findFirst({ where: { id, orgId: u.orgId } });
    if (!q) throw new NotFoundException({ code: "UNMATCHED_NOT_FOUND" });
    if (q.status !== "OPEN") throw new ConflictException({ code: "UNMATCHED_NOT_OPEN", status: q.status });
    const sp = await this.prisma.specimen.findFirst({ where: { id: specimenId, orgId: u.orgId } });
    if (!sp) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
    const msg = await this.prisma.analyzerMessage.findUniqueOrThrow({ where: { id: q.messageId } });
    const a = (await this.prisma.analyte.findMany({ where: { orgId: u.orgId } })).find((x) => x.code.toUpperCase() === q.testCode.toUpperCase() || x.analyzerCodes.some((c) => c.toUpperCase() === q.testCode.toUpperCase()));
    if (!a) throw new UnprocessableEntityException({ code: "UNKNOWN_ANALYTE" });
    await this.results.enterFromAnalyzer(u.orgId, q.instrumentId, { specimenId: sp.id, analyteId: a.id, value: q.valueNumeric != null ? Number(q.valueNumeric) : undefined, valueText: q.valueText ?? undefined, unit: q.unit ?? undefined, protocol: msg.protocol, messageId: msg.id });
    await this.prisma.unmatchedResult.update({ where: { id }, data: { status: "ASSIGNED", assignedSpecimenId: sp.id, resolvedBy: u.staffId, resolvedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "analyzer.unmatched_assigned", entityType: "UnmatchedResult", entityId: id, meta: { specimenId: sp.id, barcodeAsSent: q.specimenBarcode, test: q.testCode } });
    return { id, status: "ASSIGNED" as const, specimenId: sp.id };
  }

  async dismissUnmatched(u: AuthUser, id: string, reason: string) {
    const q = await this.prisma.unmatchedResult.findFirst({ where: { id, orgId: u.orgId } });
    if (!q) throw new NotFoundException({ code: "UNMATCHED_NOT_FOUND" });
    if (q.status !== "OPEN") throw new ConflictException({ code: "UNMATCHED_NOT_OPEN", status: q.status });
    await this.prisma.unmatchedResult.update({ where: { id }, data: { status: "DISMISSED", resolvedBy: u.staffId, resolvedAt: new Date(), resolutionNote: reason.slice(0, 300) } });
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

