import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { matchPayments, parseStatementCsv, toMinor } from "./bank-reconcile";

const day = (d: Date) => d.toISOString().slice(0, 10);
const MAX_LINES = 5000;

/** Bank reconciliation: import a statement, match credits to payments, decide the rest, close with a second person's approval. Nothing here moves money. */
@Injectable()
export class ReconciliationService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  private async statement(u: AuthUser, id: string) {
    const s = await this.prisma.bankStatement.findFirst({ where: { id, orgId: u.orgId }, include: { close: true } });
    if (!s) throw new NotFoundException({ code: "STATEMENT_NOT_FOUND" });
    return s;
  }
  private assertOpen(s: { close: { approvedAt: Date | null } | null }) { if (s.close?.approvedAt) throw new ConflictException({ code: "STATEMENT_CLOSED", message: "This statement is closed and approved" }); }

  async importCsv(u: AuthUser, csv: string, filename?: string) {
    const p = parseStatementCsv(csv);
    if (p.errors.length) throw new BadRequestException({ code: "STATEMENT_INVALID", errors: p.errors.slice(0, 20) });
    if (!p.lines.length) throw new BadRequestException({ code: "STATEMENT_EMPTY" });
    if (p.lines.length > MAX_LINES) throw new BadRequestException({ code: "STATEMENT_TOO_LARGE", max: MAX_LINES });
    const dup = await this.prisma.bankStatement.findUnique({ where: { orgId_contentHash: { orgId: u.orgId, contentHash: p.hash } } });
    if (dup) return { id: dup.id, replayed: true, lines: dup.lineCount };
    const dates = p.lines.map((l) => l.date).sort();
    const s = await this.prisma.bankStatement.create({ data: { orgId: u.orgId, uploadedBy: u.staffId, filename: filename ?? null, contentHash: p.hash, fromDate: new Date(`${dates[0]}T00:00:00Z`), toDate: new Date(`${dates.at(-1)}T00:00:00Z`), lineCount: p.lines.length, lines: { create: p.lines.map((l) => ({ orgId: u.orgId, lineNo: l.lineNo, date: new Date(`${l.date}T00:00:00Z`), amount: l.amount, reference: l.reference.slice(0, 120), description: l.description.slice(0, 240) })) } } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.import", entityType: "BankStatement", entityId: s.id, meta: { lines: p.lines.length } });
    return { id: s.id, replayed: false, lines: p.lines.length };
  }

  list(u: AuthUser) { return this.prisma.bankStatement.findMany({ where: { orgId: u.orgId }, orderBy: { createdAt: "desc" }, take: 50, include: { close: { select: { approvedAt: true, preparedBy: true } } } }); }

  async get(u: AuthUser, id: string) {
    const s = await this.statement(u, id);
    const lines = await this.prisma.bankStatementLine.findMany({ where: { statementId: id }, orderBy: { lineNo: "asc" } });
    const count = (st: string) => lines.filter((l) => l.state === st).length;
    return { id: s.id, filename: s.filename, from: day(s.fromDate), to: day(s.toDate), summary: { total: lines.length, matched: count("MATCHED"), ignored: count("IGNORED"), unmatched: count("UNMATCHED") }, close: s.close ? { preparedBy: s.close.preparedBy, approvedBy: s.close.approvedBy, approvedAt: s.close.approvedAt } : null, lines };
  }

  /** Match unmatched credit lines to successful non-cash payments around the statement dates. Ambiguous ones are left for a person. */
  async autoMatch(u: AuthUser, id: string) {
    const s = await this.statement(u, id); this.assertOpen(s);
    const lines = await this.prisma.bankStatementLine.findMany({ where: { statementId: id, state: "UNMATCHED", amount: { gt: 0 } } });
    const taken = await this.prisma.bankStatementLine.findMany({ where: { orgId: u.orgId, paymentId: { not: null } }, select: { paymentId: true } });
    const takenIds = new Set(taken.map((t) => t.paymentId));
    const pad = 5 * 86_400_000;
    const pays = (await this.prisma.payment.findMany({ where: { orgId: u.orgId, status: "SUCCEEDED", method: { in: ["CARD", "TRANSFER", "CHEQUE"] }, createdAt: { gte: new Date(s.fromDate.getTime() - pad), lte: new Date(s.toDate.getTime() + pad + 86_400_000) } } })).filter((p) => !takenIds.has(p.id));
    const r = matchPayments(pays.map((p) => ({ id: p.id, amountMinor: toMinor(p.amount.toFixed(2)), reference: p.pspRef ?? p.reference ?? "", date: day(p.createdAt) })), lines.map((l) => ({ id: l.id, amountMinor: toMinor(l.amount.toFixed(2)), reference: l.reference, date: day(l.date) })));
    await this.prisma.$transaction(async (tx) => {
      for (const m of r.matches) await tx.bankStatementLine.update({ where: { id: m.lineId }, data: { state: "MATCHED", paymentId: m.paymentId, matchKind: m.kind, decidedBy: u.staffId, decidedAt: new Date() } });
    });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.auto_match", entityType: "BankStatement", entityId: id, meta: { matched: r.matches.length, remaining: r.unmatchedLines.length } });
    return { matched: r.matches.length, stillUnmatchedLines: r.unmatchedLines.length, unmatchedPayments: r.unmatchedPayments.length };
  }

  async manualMatch(u: AuthUser, lineId: string, paymentId: string) {
    const line = await this.prisma.bankStatementLine.findFirst({ where: { id: lineId, orgId: u.orgId }, include: { statement: { include: { close: true } } } });
    if (!line) throw new NotFoundException({ code: "LINE_NOT_FOUND" }); this.assertOpen(line.statement);
    if (line.state !== "UNMATCHED") throw new ConflictException({ code: "LINE_NOT_OPEN", message: `Line is ${line.state}` });
    const pay = await this.prisma.payment.findFirst({ where: { id: paymentId, orgId: u.orgId } });
    if (!pay || pay.status !== "SUCCEEDED") throw new BadRequestException({ code: "PAYMENT_NOT_USABLE" });
    if (toMinor(pay.amount.toFixed(2)) !== toMinor(line.amount.toFixed(2))) throw new BadRequestException({ code: "AMOUNT_DIFFERS", message: "The payment and the bank line must have the same amount" });
    try { await this.prisma.bankStatementLine.update({ where: { id: lineId }, data: { state: "MATCHED", paymentId, matchKind: "MANUAL", decidedBy: u.staffId, decidedAt: new Date() } }); }
    catch (e) { if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "PAYMENT_ALREADY_MATCHED" }); throw e; }
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.match", entityType: "BankStatementLine", entityId: lineId, meta: { paymentId } });
    return { ok: true };
  }
  async unmatch(u: AuthUser, lineId: string) {
    const line = await this.prisma.bankStatementLine.findFirst({ where: { id: lineId, orgId: u.orgId }, include: { statement: { include: { close: true } } } });
    if (!line) throw new NotFoundException({ code: "LINE_NOT_FOUND" }); this.assertOpen(line.statement);
    await this.prisma.bankStatementLine.update({ where: { id: lineId }, data: { state: "UNMATCHED", paymentId: null, matchKind: null, ignoreReason: null, decidedBy: null, decidedAt: null } });
    if (line.statement.close) await this.prisma.reconciliationClose.delete({ where: { statementId: line.statementId } }); // changing a line voids a prepared (not yet approved) close
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.unmatch", entityType: "BankStatementLine", entityId: lineId });
    return { ok: true };
  }
  async ignore(u: AuthUser, lineId: string, reason: string) {
    const line = await this.prisma.bankStatementLine.findFirst({ where: { id: lineId, orgId: u.orgId }, include: { statement: { include: { close: true } } } });
    if (!line) throw new NotFoundException({ code: "LINE_NOT_FOUND" }); this.assertOpen(line.statement);
    if (line.state !== "UNMATCHED") throw new ConflictException({ code: "LINE_NOT_OPEN", message: `Line is ${line.state}` });
    await this.prisma.bankStatementLine.update({ where: { id: lineId }, data: { state: "IGNORED", ignoreReason: reason, decidedBy: u.staffId, decidedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.ignore", entityType: "BankStatementLine", entityId: lineId, meta: { reason } });
    return { ok: true };
  }

  /** Maker: the statement has no unmatched line left. */
  async prepareClose(u: AuthUser, id: string) {
    const s = await this.statement(u, id); this.assertOpen(s);
    const open = await this.prisma.bankStatementLine.count({ where: { statementId: id, state: "UNMATCHED" } });
    if (open) throw new ConflictException({ code: "UNRESOLVED_LINES", message: `${open} line(s) are still unmatched`, open });
    const [matched, ignored] = await Promise.all([this.prisma.bankStatementLine.count({ where: { statementId: id, state: "MATCHED" } }), this.prisma.bankStatementLine.count({ where: { statementId: id, state: "IGNORED" } })]);
    const c = await this.prisma.reconciliationClose.upsert({ where: { statementId: id }, create: { orgId: u.orgId, statementId: id, preparedBy: u.staffId, matchedCount: matched, ignoredCount: ignored }, update: { preparedBy: u.staffId, preparedAt: new Date(), matchedCount: matched, ignoredCount: ignored } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.prepare_close", entityType: "BankStatement", entityId: id, meta: { matched, ignored } });
    return { statementId: id, preparedBy: c.preparedBy, matched, ignored };
  }
  /** Checker: someone other than the maker. */
  async approveClose(u: AuthUser, id: string) {
    const s = await this.statement(u, id);
    if (!s.close) throw new ConflictException({ code: "NOT_PREPARED", message: "Nobody has prepared this close yet" });
    if (s.close.approvedAt) return { statementId: id, approvedBy: s.close.approvedBy, replayed: true };
    if (s.close.preparedBy === u.staffId) throw new ConflictException({ code: "MAKER_CANNOT_APPROVE", message: "The person who prepared the close cannot approve it" });
    const open = await this.prisma.bankStatementLine.count({ where: { statementId: id, state: "UNMATCHED" } });
    if (open) throw new ConflictException({ code: "UNRESOLVED_LINES", open });
    await this.prisma.reconciliationClose.update({ where: { statementId: id }, data: { approvedBy: u.staffId, approvedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reconciliation.approve_close", entityType: "BankStatement", entityId: id });
    return { statementId: id, approvedBy: u.staffId, replayed: false };
  }
}
