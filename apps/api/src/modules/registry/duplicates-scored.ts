import { hasArabicLetters, matchRecords, normalizePhone, type PatientRecord } from "@kiorly/patient-identity";

export type DupOutcome = "VERIFIED_EXISTING" | "POSSIBLE_MATCH" | "CONFLICT" | "NO_MATCH" | "INSUFFICIENT_INFO";

/**
 * Duplicate-patient detection scored by the shared matcher (@kiorly/patient-identity), replacing the old phone / DOB / name grouping.
 * Every proposed pair carries the engine's score, outcome and reasons (attribute and result only, never a value), so a supervisor sees WHY two records are proposed.
 * Nothing is merged here: the merge stays a supervisor's explicit action, and the merge endpoint itself refuses two different national ids.
 *   - equal national-id hash         -> VERIFIED_EXISTING (score 1)
 *   - two different national-id hashes -> never proposed (different people)
 *   - otherwise the engine decides on name, date of birth, phone, sex; only POSSIBLE_MATCH or better is proposed (a shared phone alone, twins and siblings are not)
 * Pairs are compared inside blocks (national id, phone, date of birth) so the cost stays near linear on a large registry.
 */
export interface ScoredRow {
  id: string; fullName: string; dateOfBirth: Date | null; phone: string | null; nationalIdHash: string | null; sex?: string | null; kiorexPassportRef?: string | null; externalId?: string | null;
}
export interface ScoredPair { aId: string; bId: string; score: number; outcome: DupOutcome; reasons: Array<{ attribute: string; result: string }> }
export interface ScoredCluster<T extends ScoredRow> { members: T[]; score: number; outcome: DupOutcome; reasons: string[]; pairs: ScoredPair[] }

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : undefined);
const sexOf = (s?: string | null): PatientRecord["sex"] => (s === "M" ? "male" : s === "F" ? "female" : undefined);
const RANK: Record<DupOutcome, number> = { VERIFIED_EXISTING: 4, POSSIBLE_MATCH: 3, CONFLICT: 2, INSUFFICIENT_INFO: 1, NO_MATCH: 0 };
const BLOCK_MAX = 400;

export function toRecord(r: ScoredRow): PatientRecord {
  const phone = r.phone ? normalizePhone(r.phone, "EG") : null;
  return {
    id: r.id, ...(r.fullName ? (hasArabicLetters(r.fullName) ? { nameAr: r.fullName } : { nameEn: r.fullName }) : {}),
    ...(phone?.valid && phone.e164 ? { mobileE164: phone.e164 } : {}), ...(r.dateOfBirth ? { dob: iso(r.dateOfBirth) } : {}), ...(sexOf(r.sex) ? { sex: sexOf(r.sex) } : {}),
    ...(r.kiorexPassportRef ? { externalIds: [{ system: "kiorex-passport", value: r.kiorexPassportRef }] } : {}),
  };
}

export function scorePair(a: ScoredRow, b: ScoredRow): ScoredPair | null {
  if (a.nationalIdHash && b.nationalIdHash) {
    if (a.nationalIdHash !== b.nationalIdHash) return null;
    const m = matchRecords(toRecord(a), toRecord(b));
    return { aId: a.id, bId: b.id, score: 1, outcome: "VERIFIED_EXISTING", reasons: [{ attribute: "nationalId", result: "agree" }, ...m.reasons.filter((r) => r.attribute !== "nationalId" && (r.result === "agree" || r.result === "disagree")).map((r) => ({ attribute: r.attribute, result: r.result }))] };
  }
  const m = matchRecords(toRecord(a), toRecord(b));
  if (m.outcome !== "VERIFIED_EXISTING" && m.outcome !== "POSSIBLE_MATCH") return null;
  return { aId: a.id, bId: b.id, score: m.score, outcome: m.outcome, reasons: m.reasons.filter((r) => r.result === "agree" || r.result === "disagree" || r.result === "partial").map((r) => ({ attribute: r.attribute, result: r.result })) };
}

/** Legacy reason codes the screen already knows, derived from the engine's reasons. */
export function legacyReasons(p: ScoredPair): string[] {
  const agree = new Set(p.reasons.filter((r) => r.result === "agree").map((r) => r.attribute));
  const out: string[] = [];
  if (agree.has("nationalId")) out.push("NATIONAL_ID");
  if (agree.has("mobile") && agree.has("dob")) out.push("PHONE_DOB");
  if (agree.has("name") && agree.has("dob")) out.push("NAME_DOB");
  return out;
}

export function scoredDuplicateClusters<T extends ScoredRow>(rows: T[]): ScoredCluster<T>[] {
  const blocks = new Map<string, number[]>();
  const add = (k: string | null | undefined, i: number) => { if (k) (blocks.get(k) ?? blocks.set(k, []).get(k)!).push(i); };
  rows.forEach((r, i) => {
    add(r.nationalIdHash && `n:${r.nationalIdHash}`, i);
    const ph = r.phone ? normalizePhone(r.phone, "EG") : null;
    if (ph?.valid && ph.e164) add(`p:${ph.e164}`, i);
    add(r.dateOfBirth && `d:${iso(r.dateOfBirth)}`, i);
  });
  const seen = new Set<string>();
  const pairs: ScoredPair[] = [];
  for (const idx of blocks.values()) {
    if (idx.length < 2 || idx.length > BLOCK_MAX) continue;
    for (let x = 0; x < idx.length; x++) for (let y = x + 1; y < idx.length; y++) {
      const a = rows[idx[x]!]!, b = rows[idx[y]!]!;
      const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const p = scorePair(a, b);
      if (p) pairs.push(p);
    }
  }
  const parent = new Map<string, string>();
  const find = (i: string): string => { const p = parent.get(i) ?? i; if (p === i) return i; const r = find(p); parent.set(i, r); return r; };
  for (const p of pairs) parent.set(find(p.bId), find(p.aId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const groups = new Map<string, Set<string>>();
  for (const p of pairs) { const root = find(p.aId); (groups.get(root) ?? groups.set(root, new Set()).get(root)!).add(p.aId).add(p.bId); }
  return [...groups.values()].map((ids) => {
    const ps = pairs.filter((p) => ids.has(p.aId)).sort((a, b) => b.score - a.score);
    const best = ps[0]!;
    return { members: [...ids].map((id) => byId.get(id)!), score: best.score, outcome: ps.reduce((o, p) => (RANK[p.outcome] > RANK[o] ? p.outcome : o), best.outcome), reasons: [...new Set(ps.flatMap(legacyReasons))], pairs: ps };
  }).sort((a, b) => b.score - a.score);
}
