import type { LedgerPostInput } from "../kernel-adapter/ports";
import { round2 } from "../common/db";

/**
 * E31 Financial Ledger posting rules (Gate D), the pattern of the Kiorly Vertical Framework `ledger` (one balanced posting per money movement, written in
 * the same transaction as the business change, idempotent on (organisation, posting key), append-only). A posting has ONE amount, one debit and one credit
 * account, so it balances by construction and every organisation nets to zero; the database repeats these rules (CHECK amount > 0 AND debit <> credit,
 * append-only trigger, unique (orgId, postingKey)).
 */
export const MAX_POSTING_KEY = 200;

/** The business posting's identity: the caller's key, else reference + legs (an invoice posts revenue and VAT as two postings of one reference). */
export function postingKeyOf(e: Pick<LedgerPostInput, "refType" | "refId" | "debit" | "credit" | "postingKey">): string {
  return (e.postingKey ?? `${e.refType}:${e.refId}:${e.debit}>${e.credit}`).slice(0, MAX_POSTING_KEY);
}

export class LedgerPostingError extends Error {
  constructor(readonly code: "LEDGER_AMOUNT_INVALID" | "LEDGER_SAME_ACCOUNT" | "LEDGER_CURRENCY_INVALID" | "LEDGER_REFERENCE_MISSING", message: string) { super(message); }
}

/** Refuses a posting that could not balance or could not be traced, before the database does. Returns the stored amount (2 decimals, exact). */
export function assertPosting(e: LedgerPostInput): number {
  const amount = round2(e.amount);
  if (!Number.isFinite(e.amount) || !(amount > 0) || Math.abs(amount - e.amount) > 1e-9) throw new LedgerPostingError("LEDGER_AMOUNT_INVALID", `ledger amount must be positive with at most 2 decimals: ${e.amount}`);
  if (e.debit === e.credit) throw new LedgerPostingError("LEDGER_SAME_ACCOUNT", "ledger debit and credit accounts must differ");
  if (!/^[A-Z]{3}$/.test(e.currency)) throw new LedgerPostingError("LEDGER_CURRENCY_INVALID", `ledger currency must be ISO 4217: ${e.currency}`);
  if (!e.orgId || !e.refType || !e.refId) throw new LedgerPostingError("LEDGER_REFERENCE_MISSING", "ledger posting needs an organisation and a reference");
  return amount;
}

/** Net per account (debit +, credit -) of a set of entries, exact to the piastre; the values of one currency always sum to zero. */
export function netByAccount(rows: { debit: string; credit: string; amount: unknown }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const a = round2(Number(r.amount));
    out[r.debit] = round2((out[r.debit] ?? 0) + a);
    out[r.credit] = round2((out[r.credit] ?? 0) - a);
  }
  return out;
}
