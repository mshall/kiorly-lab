import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import type { Db } from "../common/db";
import type { LedgerPort, LedgerPostInput } from "../kernel-adapter/ports";
import { assertPosting, netByAccount, postingKeyOf } from "./ledger-posting";

/**
 * E31 ledger on the Lab's own database (LedgerEntry). Callers pass their transaction, so the posting commits or rolls back with the payment, refund,
 * invoice or void it records. Idempotent and concurrent-safe: INSERT ... ON CONFLICT (orgId, postingKey) DO NOTHING; a racing duplicate waits for the
 * first writer and then stores nothing. Returns whether this call stored the posting.
 */
@Injectable()
export class LocalLedger implements LedgerPort {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  async post(e: LedgerPostInput, db: Db = this.prisma): Promise<boolean> {
    const amount = assertPosting(e);
    const r = await db.ledgerEntry.createMany({ data: [{ orgId: e.orgId, refType: e.refType, refId: e.refId, debit: e.debit, credit: e.credit, amount, currency: e.currency, memo: e.memo, postingKey: postingKeyOf(e) }], skipDuplicates: true });
    return r.count === 1;
  }
  async balances(orgId: string, db: Db = this.prisma): Promise<Record<string, number>> {
    return netByAccount(await db.ledgerEntry.findMany({ where: { orgId }, select: { debit: true, credit: true, amount: true } }));
  }
}
