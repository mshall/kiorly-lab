import { slo as engine } from "@kiorex/engines";

/**
 * E50 burn-rate alerting. The maths is @kiorex/engines slo (burnRate, evaluateRetained). Availability SLI = share of requests that were not a 5xx, from the
 * process-local ApiStats (ADR-085): it sees this process only, and ApiStats keeps one hour, so the slow-burn window is the retained hour and says so.
 */
export interface Slo { name: string; target: number }
export type Counts = engine.Counts;
export type Alert = ReturnType<typeof evaluate>;
export const sli = engine.sli;
export const burnRate = (s: Slo, c: Counts): number => engine.burnRate({ ...s, windowDays: 30 }, c);
export const evaluate = (s: Slo, w: { m5: Counts; m30: Counts; h1: Counts }) => engine.evaluateRetained({ ...s, windowDays: 30 }, w);
