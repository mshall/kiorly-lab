/**
 * D-FIN-PERIOD-CLOSE-1 U7 (Lab): adapter over the period tables (merged migration 20271442000200).
 * Every rule lives in @kiorly/engines accountingPeriod; this module only maps rows and calls the engine.
 */
import { accountingPeriodGuard } from '@kiorly/engines';

export interface AccountingPeriodRowLike {
  id: string; kind: string; state: string; localStart: Date | string; localEnd: Date | string;
}
const localDate = (v: Date | string): string => (typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

export function toPeriodRef(row: AccountingPeriodRowLike): accountingPeriodGuard.PeriodRef {
  return {
    id: row.id,
    kind: row.kind as accountingPeriodGuard.PeriodRef['kind'],
    state: row.state as accountingPeriodGuard.PeriodRef['state'],
    localStart: localDate(row.localStart),
    localEnd: localDate(row.localEnd),
  };
}

export function decidePostingAt(input: accountingPeriodGuard.PostInput): accountingPeriodGuard.PostDecision {
  return accountingPeriodGuard.decidePost(input);
}

export function postingAllowed(decision: accountingPeriodGuard.PostDecision): boolean {
  return decision.allow;
}
