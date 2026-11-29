/**
 * Deterministic assistance for people (ADR-090). No model, no network. Every output is a SUGGESTION for a human to review: nothing here releases, validates, diagnoses,
 * changes a reference interval, or writes a clinical record. The wording guard below keeps explanations descriptive, never interpretive.
 */
export interface CatalogueTest { code: string; nameEn: string; nameAr: string | null; loincCode: string | null }
export interface MappingSuggestion { testCode: string; nameEn: string; score: number; basis: string[] }
export interface MappingResult { term: string; status: "SUGGESTIONS" | "NO_RELIABLE_MATCH"; confidence: "HIGH" | "MEDIUM" | "LOW" | "NONE"; suggestions: MappingSuggestion[]; label: "AI_ASSIST_SUGGESTION"; requiresHumanReview: true }

/** Small, reviewable alias list (laboratory shorthand to catalogue words). Not a clinical knowledge base. */
const ALIASES: Record<string, string[]> = { sugar: ["glucose"], fbs: ["fasting", "glucose"], fbg: ["fasting", "glucose"], rbs: ["glucose"], cbc: ["complete", "blood", "count"], hb: ["haemoglobin"], hgb: ["haemoglobin"], hemoglobin: ["haemoglobin"], kft: ["kidney", "function"], rft: ["kidney", "function"], lft: ["liver"], creat: ["creatinine"], tsh: ["tsh"], urea: ["urea"], na: ["sodium"], k: ["potassium"] };
const STOP = new Set(["test", "level", "serum", "blood", "the", "of", "and", "for", "a", "total"]);
export const normalise = (s: string): string[] => s.toLowerCase().normalize("NFKD").replace(/[ً-ٰٟ]/g, "").replace(/[^a-z0-9؀-ۿ]+/g, " ").trim().split(/\s+/).filter(Boolean);
const expand = (tokens: string[]) => tokens.flatMap((t) => ALIASES[t] ?? [t]).filter((t) => !STOP.has(t));

export function suggestMapping(term: string, catalogue: CatalogueTest[], max = 3): MappingResult {
  const clean = term.slice(0, 120);
  const q = expand(normalise(clean));
  const base = { term: clean, label: "AI_ASSIST_SUGGESTION" as const, requiresHumanReview: true as const };
  if (!q.length) return { ...base, status: "NO_RELIABLE_MATCH", confidence: "NONE", suggestions: [] };
  const scored: MappingSuggestion[] = [];
  for (const t of catalogue) {
    const words = new Set(expand([...normalise(t.nameEn), ...normalise(t.nameAr ?? ""), t.code.toLowerCase()]));
    const basis: string[] = [];
    let score = 0;
    if (t.code.toLowerCase() === clean.trim().toLowerCase()) { score = 1; basis.push("code equals the term"); }
    else if (t.loincCode && clean.includes(t.loincCode)) { score = 0.98; basis.push("LOINC code in the term"); }
    else {
      const hit = q.filter((w) => words.has(w));
      if (hit.length) { const union = new Set([...q, ...words]).size; score = Math.round((hit.length / union) * 100) / 100 + (hit.length === q.length ? 0.25 : 0); basis.push(`shared words: ${hit.join(", ")}`); }
    }
    if (score > 0) scored.push({ testCode: t.code, nameEn: t.nameEn, score: Math.min(1, Math.round(score * 100) / 100), basis });
  }
  scored.sort((a, b) => b.score - a.score || a.testCode.localeCompare(b.testCode));
  const top = scored.slice(0, max);
  if (!top.length || top[0]!.score < 0.4) return { ...base, status: "NO_RELIABLE_MATCH", confidence: "NONE", suggestions: top.filter((s) => s.score >= 0.25) };
  // a near tie is uncertain: never present a coin flip as confident
  const tie = top.length > 1 && top[0]!.score - top[1]!.score < 0.1;
  const confidence = top[0]!.score >= 0.85 && !tie ? "HIGH" : top[0]!.score >= 0.6 ? "MEDIUM" : "LOW";
  return { ...base, status: "SUGGESTIONS", confidence, suggestions: top };
}

export interface Hint { kind: "DELTA_LARGE" | "QC_SHIFT" | "QC_TREND" | "VALUE_IMPLAUSIBLE"; resultId?: string; instrumentId?: string; explanation: string; severity: "INFO" | "CHECK"; label: "AI_ASSIST_HINT"; requiresHumanReview: true }
const hint = (h: Omit<Hint, "label" | "requiresHumanReview">): Hint => ({ ...h, label: "AI_ASSIST_HINT", requiresHumanReview: true });

/** Words an explanation may never contain: interpretation, diagnosis, treatment, instruction to release. */
export const FORBIDDEN_WORDING = /\b(diagnos\w*|disease|cancer|diabet\w*|anaemi\w*|anemi\w*|infect\w*|treat\w*|prescrib\w*|therap\w*|you have|patient has|release (this|the)|safe to release|approve (this|the)|normal for|abnormal for)\b/i;

/** Eight or more consecutive QC points on the same side of the mean (a shift), or six steadily rising/falling (a trend). Descriptive only; the QC rules of the lab still decide. */
export function qcHints(points: number[], mean: number, instrumentId: string): Hint[] {
  const out: Hint[] = [];
  const side = points.map((p) => Math.sign(p - mean));
  let run = 1;
  for (let i = 1; i < side.length; i++) { run = side[i] !== 0 && side[i] === side[i - 1] ? run + 1 : 1; if (run === 8) { out.push(hint({ kind: "QC_SHIFT", instrumentId, severity: "CHECK", explanation: `The last ${run} control values on this instrument are all on the same side of the target mean. Consider reviewing the calibration and reagent lot.` })); break; } }
  const tail = points.slice(-6);
  if (tail.length === 6 && tail.every((p, i) => i === 0 || p > tail[i - 1]!)) out.push(hint({ kind: "QC_TREND", instrumentId, severity: "INFO", explanation: "The last 6 control values rise steadily. Consider reviewing the trend." }));
  if (tail.length === 6 && tail.every((p, i) => i === 0 || p < tail[i - 1]!)) out.push(hint({ kind: "QC_TREND", instrumentId, severity: "INFO", explanation: "The last 6 control values fall steadily. Consider reviewing the trend." }));
  return out;
}
export function resultHints(r: { id: string; value: number | null; unit?: string | null; refHigh: number | null; deltaPercent: number | null; deltaCheckFailed: boolean }): Hint[] {
  const out: Hint[] = [];
  if (r.deltaCheckFailed || (r.deltaPercent != null && Math.abs(r.deltaPercent) >= 50)) out.push(hint({ kind: "DELTA_LARGE", resultId: r.id, severity: "CHECK", explanation: `This value differs by ${r.deltaPercent == null ? "a large amount" : `${r.deltaPercent}%`} from the same patient's previous value. Consider checking the specimen identity and the entry.` }));
  if (r.value != null && (r.value < 0 || (r.refHigh != null && r.refHigh > 0 && r.value > r.refHigh * 20))) out.push(hint({ kind: "VALUE_IMPLAUSIBLE", resultId: r.id, severity: "CHECK", explanation: "This value is far outside any usual range for the test. Consider checking for an entry or unit error." }));
  return out;
}
