// V5 Part 6: pure rules behind the Laboratory Control Tower. No database, no clock: every function takes its inputs, so each rule is unit-testable.
// Nothing here predicts anything. "At risk" is a rule on elapsed time against the lab's own turnaround target, and the analyzer suggestions are proposals that need a person.

export type TatState = "NO_TARGET" | "ON_TRACK" | "AT_RISK" | "BREACHED";
/** An item is at risk once this share of its target has elapsed. A starting proposal, not a validated threshold. */
export const AT_RISK_SHARE = 0.8;

export function tatState(now: Date, startedAt: Date, targetMinutes: number | null | undefined): { state: TatState; elapsedMinutes: number; remainingMinutes: number | null } {
  const elapsedMinutes = Math.max(0, Math.round((now.getTime() - startedAt.getTime()) / 60_000));
  if (!targetMinutes || targetMinutes <= 0) return { state: "NO_TARGET", elapsedMinutes, remainingMinutes: null };
  const remainingMinutes = targetMinutes - elapsedMinutes;
  const state: TatState = elapsedMinutes > targetMinutes ? "BREACHED" : elapsedMinutes >= targetMinutes * AT_RISK_SHARE ? "AT_RISK" : "ON_TRACK";
  return { state, elapsedMinutes, remainingMinutes };
}

export type InstrumentLoad = { id: string; name: string; active: boolean; sections: string[]; openQcBlocks: number; recentResults: number };
export type RebalanceSuggestion = { fromInstrumentId: string; toInstrumentId: string; sections: string[]; reason: string; requiresApproval: true };
export type InstrumentState = { id: string; name: string; available: boolean; unavailableBecause: "INACTIVE" | "OPEN_QC_BLOCK" | null; recentResults: number };

/** An instrument may take a section's work only if it serves that section (an empty list means all sections). Clinical and technical eligibility is a hard constraint: throughput never overrides it. */
export const serves = (i: Pick<InstrumentLoad, "sections">, section: string) => i.sections.length === 0 || i.sections.includes(section);
const shared = (a: InstrumentLoad, b: InstrumentLoad) => a.sections.length === 0 ? b.sections : b.sections.length === 0 ? a.sections : a.sections.filter((s) => b.sections.includes(s));

/** Workload is "results entered in the window", not queue length: the schema does not link an open order item to an instrument before a result exists. A suggestion needs an available peer that shares at least one section, at least `minGap` more results, and at least double the load. */
export function analyzerView(instruments: InstrumentLoad[], minGap = 20): { instruments: InstrumentState[]; suggestions: RebalanceSuggestion[] } {
  const state: InstrumentState[] = instruments.map((i) => {
    const unavailableBecause = !i.active ? "INACTIVE" as const : i.openQcBlocks > 0 ? "OPEN_QC_BLOCK" as const : null;
    return { id: i.id, name: i.name, available: unavailableBecause === null, unavailableBecause, recentResults: i.recentResults };
  });
  const suggestions: RebalanceSuggestion[] = [];
  const avail = instruments.filter((i) => i.active && i.openQcBlocks === 0);
  for (const from of instruments) {
    if (from.recentResults < minGap) continue;
    const peers = avail.filter((p) => p.id !== from.id && shared(from, p).length > 0 && from.recentResults - p.recentResults >= minGap && from.recentResults >= p.recentResults * 2).sort((a, b) => a.recentResults - b.recentResults);
    const to = peers[0];
    if (to) suggestions.push({ fromInstrumentId: from.id, toInstrumentId: to.id, sections: shared(from, to), reason: `${from.name} entered ${from.recentResults} results in the window against ${to.recentResults} on ${to.name}, which serves the same section and has no open QC block.`, requiresApproval: true });
  }
  return { instruments: state, suggestions };
}
