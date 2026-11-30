/** Pure rules of central procurement (no database). */
export interface ReqLine { itemId: string; qty: number }
export interface ReqView { id: string; number: string; labId: string; status: string; lines: ReqLine[] }

export const PR_TRANSITIONS: Record<string, readonly string[]> = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["ORDERED", "CANCELLED"],
  REJECTED: [], ORDERED: [], CANCELLED: [],
};
export const canMove = (from: string, to: string): boolean => (PR_TRANSITIONS[from] ?? []).includes(to);

/** Merges duplicate items inside one request (the same item typed twice) so a request carries one line per item. */
export function mergeLines(lines: ReqLine[]): ReqLine[] {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.itemId, Math.round(((m.get(l.itemId) ?? 0) + l.qty) * 1000) / 1000);
  return [...m].map(([itemId, qty]) => ({ itemId, qty }));
}

/** The maker-checker rule: nobody decides on their own request. */
export const selfDecision = (requestedBy: string, decidedBy: string): boolean => requestedBy === decidedBy;

export interface ConsolidatedItem { itemId: string; totalQty: number; byBranch: { labId: string; qty: number; requests: string[] }[] }
/** Sums approved lines per item across branches, keeping the per-branch split (so the stock can be shared out after receipt). Quantities are rounded to 3 decimals. */
export function consolidate(requests: ReqView[]): ConsolidatedItem[] {
  const items = new Map<string, Map<string, { qty: number; requests: Set<string> }>>();
  for (const r of requests) for (const l of r.lines) {
    const branches = items.get(l.itemId) ?? new Map();
    const b = branches.get(r.labId) ?? { qty: 0, requests: new Set<string>() };
    b.qty += l.qty; b.requests.add(r.number);
    branches.set(r.labId, b); items.set(l.itemId, branches);
  }
  return [...items].map(([itemId, branches]) => {
    const byBranch = [...branches].map(([labId, v]) => ({ labId, qty: Math.round(v.qty * 1000) / 1000, requests: [...v.requests].sort() })).sort((a, b) => a.labId.localeCompare(b.labId));
    return { itemId, totalQty: Math.round(byBranch.reduce((a, b) => a + b.qty, 0) * 1000) / 1000, byBranch };
  }).sort((a, b) => a.itemId.localeCompare(b.itemId));
}

/** Estimated unit cost: the last price paid, else the weighted average, else 0 (the buyer sets the real price on the purchase order). */
export const estimateUnitCost = (i: { lastUnitCost: number | null; avgUnitCost: number }): number => (i.lastUnitCost && i.lastUnitCost > 0 ? i.lastUnitCost : i.avgUnitCost > 0 ? i.avgUnitCost : 0);
