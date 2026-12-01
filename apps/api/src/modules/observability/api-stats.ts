/**
 * ADR-085: process-local request statistics (count, 5xx, latency) per route class, per minute, kept for one hour. Measures what this process saw since it started; it is NOT
 * fleet-wide availability. Fleet availability needs the load balancer / synthetic monitor, which this module does not claim to replace.
 */
const BUCKET_MS = 60_000;
const KEEP = 60;
export interface Bucket { t: number; n: number; err5xx: number; err4xx: number; ms: number[] }

export class ApiStats {
  private readonly routes = new Map<string, Bucket[]>();
  startedAt = Date.now();
  static routeClass(method: string, path: string): string {
    const p = path.split("?")[0]!.replace(/^\/api\/v\d+/, "").split("/").map((s) => (/^[A-Za-z0-9_-]{16,}$/.test(s) || /^\d+$/.test(s) ? ":id" : s)).join("/");
    return `${method.toUpperCase()} ${p || "/"}`;
  }
  record(method: string, path: string, status: number, ms: number, now = Date.now()) {
    const key = ApiStats.routeClass(method, path);
    let arr = this.routes.get(key);
    if (!arr) { if (this.routes.size >= 400) return; arr = []; this.routes.set(key, arr); } // bounded cardinality
    const t = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    let b = arr[arr.length - 1];
    if (!b || b.t !== t) { b = { t, n: 0, err5xx: 0, err4xx: 0, ms: [] }; arr.push(b); while (arr.length > KEEP) arr.shift(); }
    b.n++; if (status >= 500) b.err5xx++; else if (status >= 400) b.err4xx++;
    if (b.ms.length < 500) b.ms.push(ms);
  }
  /** Aggregate over routes whose key matches `match` within the last `windowMin` minutes. */
  summary(match: (k: string) => boolean, windowMin = 60, now = Date.now()) {
    let n = 0, err5xx = 0, err4xx = 0; const ms: number[] = [];
    for (const [k, arr] of this.routes) if (match(k)) for (const b of arr) if (b.t >= now - windowMin * BUCKET_MS) { n += b.n; err5xx += b.err5xx; err4xx += b.err4xx; ms.push(...b.ms); }
    return { requests: n, serverErrors: err5xx, clientErrors: err4xx, successRate: n ? round((n - err5xx) / n, 4) : null, p50Ms: pct(ms, 50), p95Ms: pct(ms, 95), p99Ms: pct(ms, 99) };
  }
  /** Share of the retained latency samples at or under `thresholdMs` for routes matching `match` (a sample is the first 500 requests of a route per minute, so this is a sampled SLI). */
  latencyCounts(match: (k: string) => boolean, thresholdMs: number, windowMin = 60, now = Date.now()): { good: number; total: number } {
    let good = 0, total = 0;
    for (const [k, arr] of this.routes) if (match(k)) for (const b of arr) if (b.t >= now - windowMin * BUCKET_MS) for (const v of b.ms) { total++; if (v <= thresholdMs) good++; }
    return { good, total };
  }
  routeKeys() { return [...this.routes.keys()]; }
}
export const apiStats = new ApiStats();
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
export function pct(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return round(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!, 2);
}
export function median(values: number[]) { return pct(values, 50); }
