/**
 * CLOSE-020 — Lab released-result adoption aggregates.
 */

export interface OrgWorkflowAgg {
  orgId: string;
  workflowsInWindow: number;
  firstAt: Date | null;
  lastAt: Date | null;
}

export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function assembleLabAdoptionSnapshot(input: {
  market: string;
  windowDays: number;
  rows: readonly OrgWorkflowAgg[];
  asOf?: Date;
}) {
  const w = input.windowDays;
  const asOf = input.asOf ?? new Date();
  return {
    schema: "kiorly.adoption-signals-snapshot.v1" as const,
    asOf: asOf.toISOString(),
    market: input.market.toUpperCase(),
    windowDays: w,
    guards: { aggregateCountsOnly: true, noPatientOrStaffIdentifiers: true },
    signals: input.rows
      .filter((r) => r.workflowsInWindow > 0 && r.firstAt)
      .map((r) => ({
        schema: "kiorly.adoption-signal.v1" as const,
        canonicalOrgId: r.orgId,
        localOrgId: r.orgId,
        vertical: "LAB" as const,
        workflowKind: "LAB_RESULT_RELEASED" as const,
        firstWorkflowOn: utcDay(r.firstAt!),
        lastWorkflowOn: r.lastAt ? utcDay(r.lastAt) : null,
        workflowsInWindow: r.workflowsInWindow,
        windowDays: w,
      })),
  };
}