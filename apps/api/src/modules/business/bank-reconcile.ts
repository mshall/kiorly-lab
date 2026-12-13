import { createHash } from "node:crypto";
import { reconcile } from "@kiorly/engines";

/**
 * E32 bank reconciliation, pure part. Money is integer minor units (piastres).
 * Statement lines are CSV: date,amount,reference,description (header row optional, `,` or `;`, quoted fields allowed).
 */
export interface Line { id: string; amountMinor: number; reference: string; date: string }
export interface Match { paymentId: string; lineId: string; kind: "EXACT" | "REFERENCE" | "AMOUNT_DATE" }
export interface MatchResult { matches: Match[]; unmatchedPayments: string[]; unmatchedLines: string[] }
/** Matching is @kiorly/engines reconcile.reconcile (exact, reference, amount and date; ambiguity on either side is left to a person). */
export function matchPayments(payments: Line[], lines: Line[], toleranceDays = 2): MatchResult {
  const r = reconcile.reconcile(payments.map((p) => ({ id: p.id, amountMinor: p.amountMinor, reference: p.reference, date: p.date })), lines.map((l) => ({ id: l.id, amountMinor: l.amountMinor, reference: l.reference, date: l.date })), toleranceDays);
  return { matches: r.matches.map((m) => ({ paymentId: m.ledgerId, lineId: m.lineId, kind: m.kind })), unmatchedPayments: r.unmatchedLedger, unmatchedLines: r.unmatchedLines };
}

export interface ParsedLine { lineNo: number; date: string; amount: string; amountMinor: number; reference: string; description: string }
export interface ParseResult { lines: ParsedLine[]; errors: string[]; hash: string }
const splitRow = (row: string, sep: string): string[] => { const out: string[] = []; let cur = ""; let q = false; for (let i = 0; i < row.length; i++) { const c = row[i]!; if (q) { if (c === '"' && row[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out.map((x) => x.trim()); };
export function parseStatementCsv(text: string): ParseResult {
  const hash = createHash("sha256").update(text.replace(/\r\n/g, "\n").trim()).digest("hex");
  const rows = text.replace(/^﻿/, "").split(/\r?\n/).filter((r) => r.trim() !== "");
  const sep = (rows[0] ?? "").split(";").length > (rows[0] ?? "").split(",").length ? ";" : ",";
  const lines: ParsedLine[] = []; const errors: string[] = [];
  rows.forEach((row, i) => {
    const c = splitRow(row, sep); if (i === 0 && !/^\d{4}-\d{2}-\d{2}/.test(c[0] ?? "")) return; // header
    const [date, amt, reference = "", description = ""] = c;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) { errors.push(`row ${i + 1}: date must be YYYY-MM-DD`); return; }
    if (!/^-?\d+(\.\d{1,2})?$/.test(amt ?? "")) { errors.push(`row ${i + 1}: amount must be a number with at most 2 decimals`); return; }
    const [w, f = ""] = (amt as string).replace("-", "").split("."); const minor = (Number(w) * 100 + Number(f.padEnd(2, "0"))) * ((amt as string).startsWith("-") ? -1 : 1);
    lines.push({ lineNo: lines.length + 1, date: date as string, amount: (amt as string), amountMinor: minor, reference, description });
  });
  return { lines, errors, hash };
}
export const toMinor = (decimalString: string): number => { const neg = decimalString.startsWith("-"); const [w, f = ""] = decimalString.replace("-", "").split("."); return (Number(w) * 100 + Number(f.padEnd(2, "0").slice(0, 2))) * (neg ? -1 : 1); };
