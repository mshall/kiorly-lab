import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";

/**
 * E46 idempotent inbound consumer with retry and dead-letter (ADR-096 G-02; contract platform/engines/event-inbox.ts; reference
 * kiorly-pharmacy/apps/api/src/outbox/inbox.service.ts, here org-scoped because Lab is multi-tenant).
 *
 * The business effect and the inbox row are written in ONE transaction, and the row is claimed first, so a duplicate, a parallel duplicate
 * or a crash never applies an effect twice. Handler failures:
 *   - an HttpException below 500 is a PERMANENT answer (bad or conflicting event): rethrown unchanged to the sender, nothing recorded (the sender sees today's behaviour);
 *   - anything else (database down, timeout, bug) is TRANSIENT: the row is stored FAILED with exponential backoff and jitter; after maxAttempts it is DEAD;
 *   - DEAD rows are only revived by an operator through replay(), scoped to one organisation, audited by the caller.
 * Nothing uses this until a flow opts in behind its own switch.
 */
export type InboxOutcome = "APPLIED" | "DUPLICATE_IGNORED" | "RETRY_SCHEDULED" | "DEAD_LETTERED" | "NOT_DUE";
export interface InboxEventIn { orgId: string; consumer: string; eventId: string; eventType: string; payload: unknown }
export interface InboxRetry { maxAttempts: number; baseMs: number; capMs: number; random: () => number }
export const defaultInboxRetry = (random: () => number = Math.random): InboxRetry => ({ maxAttempts: 5, baseMs: 1000, capMs: 60_000, random });
/** Full-jitter exponential backoff: random in [0, min(cap, base * 2^(attempt-1))). */
export const inboxBackoffMs = (attempt: number, p: InboxRetry): number => Math.floor(p.random() * Math.min(p.capMs, p.baseMs * 2 ** (attempt - 1)));
export type InboxTx = Prisma.TransactionClient;
export type InboxHandler = (tx: InboxTx, row: { orgId: string; eventId: string; eventType: string; payload: unknown }) => Promise<unknown>;

class DuplicateClaim extends Error {}
const isPermanent = (err: unknown): err is HttpException => err instanceof HttpException && err.getStatus() < 500;

@Injectable()
export class InboundInboxService {
  private readonly handlers = new Map<string, InboxHandler>();
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  /** A consumer registers the handler that replay() uses to re-run a stored event. */
  register(consumer: string, handler: InboxHandler): void { this.handlers.set(consumer, handler); }

  async deliver(e: InboxEventIn, handler: InboxHandler, opts: { retry?: InboxRetry; now?: () => Date; onPermanent?: "throw" | "dead" } = {}): Promise<{ outcome: InboxOutcome; result?: unknown; attempts?: number; nextAttemptAt?: Date }> {
    const retry = opts.retry ?? defaultInboxRetry();
    const now = opts.now ?? (() => new Date());
    const key = { orgId_consumer_eventId: { orgId: e.orgId, consumer: e.consumer, eventId: e.eventId } };
    const prev = await this.prisma.inboxEvent.findUnique({ where: key });
    if (prev?.state === "PROCESSED") return { outcome: "DUPLICATE_IGNORED" };
    if (prev?.state === "DEAD") return { outcome: "DEAD_LETTERED", attempts: prev.attempts };
    if (prev && prev.nextAttemptAt.getTime() > now().getTime()) return { outcome: "NOT_DUE", attempts: prev.attempts, nextAttemptAt: prev.nextAttemptAt };
    const attempts = (prev?.attempts ?? 0) + 1;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // claim FIRST inside the transaction: the unique (org, consumer, eventId) index serialises parallel duplicates, so the handler runs for exactly one of them
        if (prev) {
          const claimed = await tx.inboxEvent.updateMany({ where: { orgId: e.orgId, consumer: e.consumer, eventId: e.eventId, state: "FAILED", attempts: prev.attempts }, data: { state: "PROCESSED", attempts, lastError: null } });
          if (claimed.count === 0) throw new DuplicateClaim();
        } else {
          await tx.inboxEvent.create({ data: { orgId: e.orgId, consumer: e.consumer, eventId: e.eventId, eventType: e.eventType, state: "PROCESSED", attempts, payload: e.payload as Prisma.InputJsonValue } });
        }
        return handler(tx, e);
      });
      return { outcome: "APPLIED", result, attempts };
    } catch (err) {
      if (err instanceof DuplicateClaim || (err as { code?: string })?.code === "P2002") return { outcome: "DUPLICATE_IGNORED" };
      const permanent = isPermanent(err);
      if (permanent && (opts.onPermanent ?? "throw") === "throw") throw err;
      const msg = `${(err as Error)?.name ?? "Error"}: ${(err instanceof Error ? err.message : String(err))}`.slice(0, 300);
      const dead = permanent || attempts >= retry.maxAttempts;
      const next = new Date(now().getTime() + inboxBackoffMs(attempts, retry));
      await this.prisma.inboxEvent.upsert({
        where: key,
        create: { orgId: e.orgId, consumer: e.consumer, eventId: e.eventId, eventType: e.eventType, state: dead ? "DEAD" : "FAILED", attempts, nextAttemptAt: next, lastError: msg, payload: e.payload as Prisma.InputJsonValue },
        update: { state: dead ? "DEAD" : "FAILED", attempts, nextAttemptAt: next, lastError: msg },
      });
      if (dead) await this.audit.record({ orgId: e.orgId, actorId: null, action: "inbox.dead_lettered", entityType: "InboxEvent", entityId: e.eventId, meta: { consumer: e.consumer, attempts, permanent } });
      return { outcome: dead ? "DEAD_LETTERED" : "RETRY_SCHEDULED", attempts, nextAttemptAt: next };
    }
  }

  /**
   * Controlled replay: an operator names event ids of ONE organisation and consumer; DEAD (and due-or-not FAILED) rows are reset and re-run through the
   * consumer's registered handler from the stored payload. Rows of other organisations are never touched. The caller audits who did it.
   */
  async replay(orgId: string, consumer: string, eventIds: string[], now: () => Date = () => new Date()): Promise<{ eventId: string; outcome: InboxOutcome | "NOT_FOUND" | "NO_HANDLER" }[]> {
    const handler = this.handlers.get(consumer);
    const out: { eventId: string; outcome: InboxOutcome | "NOT_FOUND" | "NO_HANDLER" }[] = [];
    for (const eventId of [...new Set(eventIds)]) {
      const row = await this.prisma.inboxEvent.findUnique({ where: { orgId_consumer_eventId: { orgId, consumer, eventId } } });
      if (!row || row.state === "PROCESSED") { out.push({ eventId, outcome: row ? "DUPLICATE_IGNORED" : "NOT_FOUND" }); continue; }
      if (!handler) { out.push({ eventId, outcome: "NO_HANDLER" }); continue; }
      await this.prisma.inboxEvent.updateMany({ where: { orgId, consumer, eventId, state: { in: ["DEAD", "FAILED"] } }, data: { state: "FAILED", attempts: 0, nextAttemptAt: now(), lastError: null } });
      const r = await this.deliver({ orgId, consumer, eventId, eventType: row.eventType, payload: row.payload }, handler, { now, onPermanent: "dead" });
      out.push({ eventId, outcome: r.outcome });
    }
    return out;
  }

  list(orgId: string, q: { state?: string; consumer?: string; limit?: number }) {
    return this.prisma.inboxEvent.findMany({
      where: { orgId, ...(q.state ? { state: q.state } : {}), ...(q.consumer ? { consumer: q.consumer } : {}) },
      orderBy: { updatedAt: "desc" }, take: Math.min(200, Math.max(1, q.limit ?? 50)),
      select: { id: true, consumer: true, eventId: true, eventType: true, state: true, attempts: true, nextAttemptAt: true, lastError: true, createdAt: true, updatedAt: true },
    });
  }

  async summary(orgId: string) {
    const rows = await this.prisma.inboxEvent.groupBy({ by: ["consumer", "state"], where: { orgId }, _count: { _all: true } });
    return rows.map((r) => ({ consumer: r.consumer, state: r.state, count: r._count._all }));
  }
}
