import { HttpException, Inject, Injectable } from "@nestjs/common";
import { eventInbox, inboxRunner } from "@kiorly/engines";
import type { Prisma } from "../generated/prisma/client";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";

/**
 * E46 idempotent inbound consumer with retry, dead-letter and controlled replay (ADR-096 G-02). The state machine is the shared
 * @kiorly/engines `inboxRunner.InboxRunner` (claim-then-handle in ONE transaction, backoff with jitter, dead letter, replay); this file is only the
 * Prisma store for it, Lab's permanent-answer rule and the operator list. Organisation-scoped (Lab is multi-tenant).
 *   - an HttpException below 500 is a PERMANENT answer (bad or conflicting event): rethrown unchanged to the sender, nothing recorded;
 *   - anything else is TRANSIENT: stored FAILED with exponential backoff and jitter; after maxAttempts it is DEAD (audited);
 *   - DEAD rows are revived only by an operator replay, scoped to one organisation, audited by the caller.
 * Nothing uses this until a flow opts in behind its own switch.
 */
export type InboxOutcome = inboxRunner.InboxOutcome;
export type InboxEventIn = inboxRunner.InboxEventIn;
export type InboxTx = Prisma.TransactionClient;
export type InboxHandler = (tx: InboxTx, row: { orgId: string; eventId: string; eventType: string; payload: unknown }) => Promise<unknown>;

const isPermanent = (err: unknown): boolean => err instanceof HttpException && err.getStatus() < 500;
const keyOf = (orgId: string, consumer: string, eventId: string) => ({ orgId_consumer_eventId: { orgId, consumer, eventId } });

/** Prisma adapter for the engine's `InboxStore` port (unique key: organisation, consumer, event). */
export class PrismaInboxStore implements inboxRunner.InboxStore<InboxTx> {
  constructor(private readonly prisma: PrismaService) {}
  async find(orgId: string, consumer: string, eventId: string): Promise<inboxRunner.InboxRecord | null> {
    const r = await this.prisma.inboxEvent.findUnique({ where: keyOf(orgId, consumer, eventId) });
    return r ? { orgId: r.orgId, consumer: r.consumer, eventId: r.eventId, eventType: r.eventType, state: r.state as inboxRunner.InboxRecordState, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt, lastError: r.lastError, payload: r.payload } : null;
  }
  async save(r: inboxRunner.InboxRecord): Promise<void> {
    const data = { state: r.state, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt, lastError: r.lastError };
    await this.prisma.inboxEvent.upsert({ where: keyOf(r.orgId, r.consumer, r.eventId), create: { orgId: r.orgId, consumer: r.consumer, eventId: r.eventId, eventType: r.eventType, payload: r.payload as Prisma.InputJsonValue, ...data }, update: data });
  }
  async applyOnce(e: inboxRunner.InboxEventIn, prev: inboxRunner.InboxRecord | null, attempts: number, handler: (tx: InboxTx) => Promise<unknown>) {
    class Lost extends Error {}
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // claim FIRST inside the transaction: the unique (org, consumer, eventId) index serialises parallel duplicates, so the handler runs for exactly one of them
        if (prev) {
          const claimed = await tx.inboxEvent.updateMany({ where: { orgId: e.orgId, consumer: e.consumer, eventId: e.eventId, state: "FAILED", attempts: prev.attempts }, data: { state: "PROCESSED", attempts, lastError: null } });
          if (claimed.count === 0) throw new Lost();
        } else {
          await tx.inboxEvent.create({ data: { orgId: e.orgId, consumer: e.consumer, eventId: e.eventId, eventType: e.eventType, state: "PROCESSED", attempts, payload: e.payload as Prisma.InputJsonValue } });
        }
        return handler(tx);
      });
      return { status: "APPLIED" as const, result };
    } catch (err) {
      if (err instanceof Lost) return { status: "DUPLICATE" as const };
      throw err;
    }
  }
  async resetDead(orgId: string, consumer: string, eventIds: string[]): Promise<number> {
    return (await this.prisma.inboxEvent.updateMany({ where: { orgId, consumer, eventId: { in: eventIds }, state: "DEAD" }, data: { state: "FAILED", attempts: 0, nextAttemptAt: new Date(), lastError: null } })).count;
  }
  isDuplicateError(err: unknown): boolean { return (err as { code?: string })?.code === "P2002"; }
}

@Injectable()
export class InboundInboxService {
  private readonly handlers = new Map<string, InboxHandler>();
  private readonly runner: inboxRunner.InboxRunner<InboxTx>;
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {
    this.runner = new inboxRunner.InboxRunner<InboxTx>(new PrismaInboxStore(prisma), {
      permanent: isPermanent,
      onDead: (e, info) => this.audit.record({ orgId: e.orgId, actorId: null, action: "inbox.dead_lettered", entityType: "InboxEvent", entityId: e.eventId, meta: { consumer: e.consumer, attempts: info.attempts, permanent: info.permanent } }),
    });
  }

  /** A consumer registers the handler that replay() uses to re-run a stored event. */
  register(consumer: string, handler: InboxHandler): void { this.handlers.set(consumer, handler); }

  deliver(e: InboxEventIn, handler: InboxHandler, opts: { retry?: eventInbox.RetryPolicy; now?: () => Date; onPermanent?: "throw" | "dead" } = {}) {
    return this.runner.deliverDetailed(e, (tx, ev) => handler(tx, ev), opts);
  }

  /**
   * Controlled replay: an operator names event ids of ONE organisation and consumer; DEAD and FAILED rows are reset and re-run through the consumer's
   * registered handler from the stored payload (a permanent rejection dead-letters at once). Rows of other organisations are never touched. The caller audits who did it.
   */
  async replay(orgId: string, consumer: string, eventIds: string[], now: () => Date = () => new Date()): Promise<{ eventId: string; outcome: InboxOutcome | "NOT_FOUND" | "NO_HANDLER" }[]> {
    const handler = this.handlers.get(consumer);
    const out: { eventId: string; outcome: InboxOutcome | "NOT_FOUND" | "NO_HANDLER" }[] = [];
    for (const eventId of [...new Set(eventIds)]) {
      const row = await this.prisma.inboxEvent.findUnique({ where: keyOf(orgId, consumer, eventId) });
      if (!row || row.state === "PROCESSED") { out.push({ eventId, outcome: row ? "DUPLICATE_IGNORED" : "NOT_FOUND" }); continue; }
      if (!handler) { out.push({ eventId, outcome: "NO_HANDLER" }); continue; }
      await this.prisma.inboxEvent.updateMany({ where: { orgId, consumer, eventId, state: { in: ["DEAD", "FAILED"] } }, data: { state: "FAILED", attempts: 0, nextAttemptAt: now(), lastError: null } });
      const r = await this.runner.deliverDetailed({ orgId, consumer, eventId, eventType: row.eventType, payload: row.payload }, (tx, ev) => handler(tx, ev), { now, onPermanent: "dead" });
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
