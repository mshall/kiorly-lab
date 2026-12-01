import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { appConfig } from "../config/app-config";
import { auditChain } from "@kiorex/engines";

const BATCH = 2000;
/** Rows younger than this are not sealed yet, so a slow transaction that commits late cannot land behind a seal (clock and commit skew). */
export const SEAL_LAG_MS = 120_000;

/** Failure kinds are the engine's (auditChain.VerifyFailure["reason"]) plus the one check that is Lab storage: the append-only trigger. */
export type IntegrityFailure = auditChain.VerifyFailure | { kind: "APPEND_ONLY_TRIGGER_MISSING_OR_DISABLED" };

export interface IntegrityReport {
  ok: boolean;
  seals: number;
  sealedRows: number;
  unsealedRows: number;
  headHash: string | null;
  lastSealedAt: string | null;
  appendOnlyTrigger: boolean;
  failure?: { kind: string; seq?: number };
  failures: auditChain.VerifyFailure[];
  note: string;
}

const toCheckpoint = (r: { seq: number; lastAt: Date; lastAuditId: string; rowCount: number; headHash: string; prevSealHash: string | null }): auditChain.Checkpoint =>
  ({ seq: r.seq, upToAt: r.lastAt, upToId: r.lastAuditId, rowCount: r.rowCount, chainHash: r.headHash, prevChainHash: r.prevSealHash ?? auditChain.GENESIS });

/**
 * Prisma adapter for the E48 `AuditStore` port (@kiorex/engines auditChain). Storage only: chain, seal and verify live in the engine.
 * AuditChainSeal columns map: lastAt = upToAt, lastAuditId = upToId, headHash = chainHash, prevSealHash = prevChainHash; sealHash repeats chainHash (column is NOT NULL, kept for the table shape).
 */
export class PrismaAuditStore implements auditChain.AuditStore {
  constructor(private readonly prisma: PrismaService, private readonly sealedBy: string | null = null) {}
  async checkpoints(orgId: string) { return (await this.prisma.auditChainSeal.findMany({ where: { orgId }, orderBy: { seq: "asc" } })).map(toCheckpoint); }
  async latestCheckpoint(orgId: string) { const r = await this.prisma.auditChainSeal.findFirst({ where: { orgId }, orderBy: { seq: "desc" } }); return r ? toCheckpoint(r) : null; }
  async *rows(orgId: string, after: auditChain.Cursor | null, upTo: auditChain.Cursor | null): AsyncGenerator<auditChain.ChainRow> {
    let cursor = after;
    for (;;) {
      const batch = await this.prisma.auditLog.findMany({
        where: { orgId, ...(cursor ? { OR: [{ at: { gt: cursor.at } }, { at: cursor.at, id: { gt: cursor.id } }] } : {}), ...(upTo ? { AND: [{ OR: [{ at: { lt: upTo.at } }, { at: upTo.at, id: { lte: upTo.id } }] }] } : {}) },
        orderBy: [{ at: "asc" }, { id: "asc" }], take: BATCH,
      });
      for (const r of batch) yield r as unknown as auditChain.ChainRow;
      if (batch.length < BATCH) return;
      const last = batch[batch.length - 1]!; cursor = { at: last.at, id: last.id };
    }
  }
  async insertCheckpoint(orgId: string, cp: auditChain.Checkpoint) {
    try {
      await this.prisma.auditChainSeal.create({ data: { orgId, seq: cp.seq, rowCount: cp.rowCount, lastAuditId: cp.upToId, lastAt: cp.upToAt, headHash: cp.chainHash, prevSealHash: cp.prevChainHash, sealHash: cp.chainHash, sealedBy: this.sealedBy } });
      return "CREATED" as const;
    } catch (e) { if ((e as { code?: string }).code === "P2002") return "CONFLICT" as const; throw e; }
  }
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

  /** Seals every audit row of the organisation older than lagMs that is not sealed yet. A concurrent seal of the same organisation is resolved by the engine (unique seq, recompute). */
  async seal(orgId: string, actorId: string | null, lagMs = SEAL_LAG_MS): Promise<{ sealed: boolean; seq?: number; newRows?: number; rowCount?: number; headHash?: string; reason?: string }> {
    const r = await auditChain.sealAudit(new PrismaAuditStore(this.prisma, actorId), orgId, { marginMs: lagMs });
    if (r.sealed) {
      const all = await this.prisma.auditChainSeal.aggregate({ where: { orgId }, _sum: { rowCount: true } });
      return { sealed: true, seq: r.seq, newRows: r.rows, rowCount: all._sum.rowCount ?? r.rows, headHash: r.chainHash };
    }
    return { sealed: false, reason: r.reason === "NOTHING_TO_SEAL" ? "NOTHING_NEW_TO_SEAL" : r.reason };
  }

  /** Recomputes every sealed segment and compares (engine), plus the one Lab-storage check: the append-only trigger is present and enabled. Read-only. */
  async verify(orgId: string): Promise<IntegrityReport> {
    const trig: { tgenabled: string }[] = await this.prisma.$queryRaw`SELECT t.tgenabled::text AS tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname = 'AuditLog' AND t.tgname = 'audit_log_append_only'`;
    const appendOnlyTrigger = trig.length === 1 && trig[0]!.tgenabled !== "D";
    const r = await auditChain.verifyAudit(new PrismaAuditStore(this.prisma), orgId);
    const last = await this.prisma.auditChainSeal.findFirst({ where: { orgId }, orderBy: { seq: "desc" } });
    const first = r.failures[0];
    return {
      ok: r.ok && appendOnlyTrigger, seals: r.checkpoints, sealedRows: r.sealedRows, unsealedRows: r.unsealedRows, headHash: last?.headHash ?? null,
      lastSealedAt: r.lastSealedAt?.toISOString() ?? null, appendOnlyTrigger,
      failure: first ? { kind: first.reason, seq: first.seq } : appendOnlyTrigger ? undefined : { kind: "APPEND_ONLY_TRIGGER_MISSING_OR_DISABLED" },
      failures: r.failures,
      note: "Detects edits, removals and back-dated inserts before the last seal. An attacker who can rewrite the seal table too is only caught by comparing headHash with a copy kept outside the database.",
    };
  }
}
