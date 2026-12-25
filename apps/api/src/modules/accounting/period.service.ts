import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { toPeriodRef } from './period-store';

/** D-FIN-PERIOD-CLOSE-1 U7 (Lab): read side over the merged period tables. */
@Injectable()
export class AccountingPeriodService {
  constructor(private readonly prisma: PrismaService) {}

  listPeriods(orgId: string, ledgerId?: string) {
    return this.prisma.accountingPeriod.findMany({
      where: { orgId, ...(ledgerId ? { ledgerId } : {}) },
      orderBy: [{ localStart: 'asc' }],
    });
  }

  /** Snapshot: every period of the ledger as the engine guard sees it (PeriodRef). */
  async snapshot(orgId: string, ledgerId: string) {
    const periods = await this.listPeriods(orgId, ledgerId);
    return {
      ledgerId,
      generatedAt: new Date().toISOString(),
      periods: periods.map((p) => ({ ...toPeriodRef(p), label: p.label, version: p.version, reopenCount: p.reopenCount })),
    };
  }
}
