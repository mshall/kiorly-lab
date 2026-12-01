import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { appConfig } from "../config/app-config";
import { GENESIS, nextChain, sealHashOf, type ChainRow } from "./audit-chain";

const BATCH = 2000;
/** Rows younger than this are not sealed yet, so a slow transaction that commits late cannot land behind a seal (clock and commit skew). */
export const SEAL_LAG_MS = 120_000;

export type IntegrityFailure =
  | { kind: "SEAL_SEQUENCE_GAP"; seq: number }
  | { kind: "SEAL_TAMPERED"; seq: number }
  | { kind: "SEAL_LINK_BROKEN"; seq: number }
  | { kind: "ROWS_MODIFIED_REMOVED_OR_INSERTED"; seq: number; message: string }
  | { kind: "FEWER_ROWS_THAN_SEALED"; seq: number; sealedRows: number; foundRows: number }
  | { kind: "APPEND_ONLY_TRIGGER_MISSING_OR_DISABLED" };

export interface IntegrityReport {
  ok: boolean;
  seals: number;
  sealedRows: number;
  unsealedRows: number;
  headHash: string | null;
  lastSealedAt: string | null;
  appendOnlyTrigger: boolean;
  failure?: IntegrityFailure;
  note: string;
}

@Injectable()
export class AuditIntegrityService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(AuditIntegrityService.name);
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Optional job: LAB_AUDIT_SEAL_INTERVAL_MIN=N seals every organisation every N minutes. Unset (default) = no job; sealing is then on demand. */
  onModuleInit() {
    const min = Number(process.env.LAB_AUDIT_SEAL_INTERVAL_MIN);
    if (appConfig.timersEnabled() && min > 0) {
      this.timer = setInterval(() => void this.sealAll().catch((e) => this.log.warn(`audit seal sweep failed: ${(e as Error).message}`)), Math.max(1, min) * 60_000);
      this.timer.unref();
    }
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async sealAll(lagMs = SEAL_LAG_MS): Promise<{ orgs: number; sealed: number }> {
    const orgs = await this.prisma.tenant.findMany({ select: { id: true } });
    let sealed = 0;
    for (const o of orgs) if ((await this.seal(o.id, null, lagMs)).sealed) sealed++;
    return { orgs: orgs.length, sealed };
  }

  private async *rowsAfter(orgId: string, after: { at: Date; id: string } | null, upTo?: Date): AsyncGenerator<ChainRow[]> {
    let cursor = after;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: { orgId, ...(upTo ? { at: { lte: upTo } } : {}), ...(cursor ? { OR: [{ at: { gt: cursor.at } }, { at: cursor.at, id: { gt: cursor.id } }] } : {}) },
        orderBy: [{ at: "asc" }, { id: "asc" }], take: BATCH,
      });
      if (!rows.length) return;
      yield rows.map((r) => ({ id: r.id, orgId: r.orgId, actorId: r.actorId, action: r.action, entityType: r.entityType, entityId: r.entityId, meta: r.meta, at: r.at }));
      cursor = { at: rows[rows.length - 1]!.at, id: rows[rows.length - 1]!.id };
      if (rows.length < BATCH) return;
    }
  }

  /** Seals every audit row of the organisation older than lagMs that is not sealed yet. Serialised per organisation. */
  async seal(orgId: string, actorId: string | null, lagMs = SEAL_LAG_MS): Promise<{ sealed: boolean; seq?: number; newRows?: number; rowCount?: number; headHash?: string; reason?: string }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"auditseal:" + orgId}))`;
      const last = await tx.auditChainSeal.findFirst({ where: { orgId }, orderBy: { seq: "desc" } });
      const cutoff = new Date(Date.now() - lagMs);
      let head = last?.headHash ?? GENESIS;
      let added = 0;
      let tail: ChainRow | null = null;
      for await (const batch of this.rowsAfter(orgId, last ? { at: last.lastAt, id: last.lastAuditId } : null, cutoff)) {
        for (const r of batch) { head = nextChain(head, r); added++; tail = r; }
      }
      if (!tail) return { sealed: false, reason: "NOTHING_NEW_TO_SEAL" };
      const core = { orgId, seq: (last?.seq ?? 0) + 1, rowCount: (last?.rowCount ?? 0) + added, lastAuditId: tail.id, lastAt: tail.at, headHash: head, prevSealHash: last?.sealHash ?? null };
      await tx.auditChainSeal.create({ data: { ...core, sealHash: sealHashOf(core), sealedBy: actorId } });
      return { sealed: true, seq: core.seq, newRows: added, rowCount: core.rowCount, headHash: head };
    }, { timeout: 120_000 });
  }

  /** Recomputes the whole chain and compares it with every seal. Read-only. */
  async verify(orgId: string): Promise<IntegrityReport> {
    const trig: { tgenabled: string }[] = await this.prisma.$queryRaw`SELECT t.tgenabled::text AS tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname = 'AuditLog' AND t.tgname = 'audit_log_append_only'`;
    const appendOnlyTrigger = trig.length === 1 && trig[0]!.tgenabled !== "D";
    const seals = await this.prisma.auditChainSeal.findMany({ where: { orgId }, orderBy: { seq: "asc" } });
    const total = await this.prisma.auditLog.count({ where: { orgId } });
    const base = { seals: seals.length, appendOnlyTrigger };
    const finish = (r: Omit<IntegrityReport, "seals" | "appendOnlyTrigger" | "note">): IntegrityReport => ({
      ...base, ...r, ok: r.ok && appendOnlyTrigger, failure: r.failure ?? (appendOnlyTrigger ? undefined : { kind: "APPEND_ONLY_TRIGGER_MISSING_OR_DISABLED" }),
      note: "Detects edits, removals and back-dated inserts before the last seal. An attacker who can rewrite the seal table too is only caught by comparing headHash with a copy kept outside the database.",
    });
    let head = GENESIS, counted = 0, prevSealHash: string | null = null;
    const it = this.rowsAfter(orgId, null);
    let buf: ChainRow[] = [];
    let done = false;
    const take = async (): Promise<ChainRow | null> => {
      if (!buf.length && !done) { const n = await it.next(); if (n.done) done = true; else buf = n.value; }
      return buf.shift() ?? null;
    };
    for (const [i, s] of seals.entries()) {
      if (s.seq !== i + 1) return finish({ ok: false, sealedRows: counted, unsealedRows: total - counted, headHash: head, lastSealedAt: null, failure: { kind: "SEAL_SEQUENCE_GAP", seq: s.seq } });
      if (sealHashOf({ orgId: s.orgId, seq: s.seq, rowCount: s.rowCount, lastAuditId: s.lastAuditId, lastAt: s.lastAt, headHash: s.headHash, prevSealHash: s.prevSealHash }) !== s.sealHash) return finish({ ok: false, sealedRows: counted, unsealedRows: total - counted, headHash: head, lastSealedAt: null, failure: { kind: "SEAL_TAMPERED", seq: s.seq } });
      if ((s.prevSealHash ?? null) !== prevSealHash) return finish({ ok: false, sealedRows: counted, unsealedRows: total - counted, headHash: head, lastSealedAt: null, failure: { kind: "SEAL_LINK_BROKEN", seq: s.seq } });
      let lastRow: ChainRow | null = null;
      while (counted < s.rowCount) {
        const r = await take();
        if (!r) return finish({ ok: false, sealedRows: counted, unsealedRows: 0, headHash: head, lastSealedAt: null, failure: { kind: "FEWER_ROWS_THAN_SEALED", seq: s.seq, sealedRows: s.rowCount, foundRows: counted } });
        head = nextChain(head, r); counted++; lastRow = r;
      }
      if (head !== s.headHash || lastRow?.id !== s.lastAuditId) return finish({ ok: false, sealedRows: counted, unsealedRows: total - counted, headHash: head, lastSealedAt: null, failure: { kind: "ROWS_MODIFIED_REMOVED_OR_INSERTED", seq: s.seq, message: `rows up to seal ${s.seq} no longer match the sealed chain` } });
      prevSealHash = s.sealHash;
    }
    const lastSeal = seals[seals.length - 1];
    return finish({ ok: true, sealedRows: counted, unsealedRows: total - counted, headHash: lastSeal?.headHash ?? null, lastSealedAt: lastSeal?.lastAt.toISOString() ?? null });
  }
}
