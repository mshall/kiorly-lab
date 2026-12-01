/**
 * E50 burn-rate alerting (contract mirrors platform/engines/slo.ts). Availability SLI = share of requests that were not a 5xx, from the process-local
 * ApiStats (ADR-085): it sees this process only, and ApiStats keeps one hour, so the slow-burn (6 h) window is approximated by that hour and says so.
 */
export interface Slo { name: string; target: number }
export interface Counts { good: number; total: number }
export const sli = (c: Counts): number => (c.total === 0 ? 1 : c.good / c.total);
export function burnRate(slo: Slo, c: Counts): number { const budget = 1 - slo.target; return budget <= 0 ? (sli(c) < 1 ? Infinity : 0) : (1 - sli(c)) / budget; }
export interface Alert { severity: "PAGE" | "TICKET" | "NONE"; reason: string; burn: { m5: number; m30: number; h1: number } }
const r2 = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : n);
export function evaluate(slo: Slo, w: { m5: Counts; m30: Counts; h1: Counts }): Alert {
  const burn = { m5: r2(burnRate(slo, w.m5)), m30: r2(burnRate(slo, w.m30)), h1: r2(burnRate(slo, w.h1)) };
  if (burn.h1 >= 14.4 && burn.m5 >= 14.4) return { severity: "PAGE", reason: "fast burn (14.4x over 1 h and 5 min)", burn };
  if (burn.h1 >= 6 && burn.m30 >= 6) return { severity: "TICKET", reason: "slow burn (6x over the retained hour and 30 min; a true 6 h window needs the load balancer metrics)", burn };
  return { severity: "NONE", reason: "within budget", burn };
}
