import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { apiStats } from "./process-stats";
import { LATENCY_TARGET, LATENCY_THRESHOLD_MS, RELEASE_TAT, ROUTE_CLASSES } from "./slo-definitions";
import { burnRate, evaluate, sli, type Counts } from "./slo";

export interface SloLine { id: string; kind: "availability" | "latency_p95" | "release_tat"; routeClass: string; target: number; thresholdMs?: number; thresholdMinutes?: number; status: "OK" | "BREACH" | "NO_DATA"; sli: number | null; samples: number; burn: { m5: number; m30: number; h1: number } | null; alert: { severity: string; reason: string } | null }

/** E50: the state of every SLO. Availability and latency come from the process-local ApiStats (last hour, this process only); release TAT from the database, per organisation. */
@Injectable()
export class SloStateService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private fromWindows(id: string, kind: SloLine["kind"], routeClass: string, target: number, w: (min: number) => Counts, extra: Partial<SloLine> = {}): SloLine {
    const slo = { name: id, target };
    const win = { m5: w(5), m30: w(30), h1: w(60) };
    const alert = evaluate(slo, win);
    const h1 = win.h1;
    return {
      id, kind, routeClass, target, ...extra, samples: h1.total, sli: h1.total ? sli(h1) : null,
      status: !h1.total ? "NO_DATA" : sli(h1) >= target ? "OK" : "BREACH",
      burn: { m5: burnRate(slo, win.m5), m30: burnRate(slo, win.m30), h1: burnRate(slo, win.h1) },
      alert: { severity: alert.severity, reason: alert.reason },
    };
  }

  /** Availability and latency SLOs of every route class, from the process-local request statistics. */
  httpState(now = Date.now()): SloLine[] {
    const out: SloLine[] = [];
    for (const c of ROUTE_CLASSES) {
      const own = (k: string) => c.match(k) && ROUTE_CLASSES.find((x) => x.match(k))?.id === c.id;
      out.push(this.fromWindows(`${c.id}.availability`, "availability", c.id, c.availabilityTarget, (min) => { const r = apiStats.summary(own, min, now); return { good: r.requests - r.serverErrors, total: r.requests }; }));
      out.push(this.fromWindows(`${c.id}.latency_p95`, "latency_p95", c.id, LATENCY_TARGET, (min) => apiStats.latencyCounts(own, LATENCY_THRESHOLD_MS, min, now), { thresholdMs: LATENCY_THRESHOLD_MS }));
    }
    return out;
  }

  /** Reports signed in the window: released within the target minutes = good; released late = bad; not released and already past the target = bad; not released yet but still inside the target = not counted. */
  async releaseTat(orgId: string, windowHours: number = RELEASE_TAT.defaultWindowHours, now = new Date()): Promise<SloLine & { pendingInsideTarget: number; medianMinutes: number | null }> {
    const since = new Date(now.getTime() - windowHours * 3_600_000);
    const reports = await this.prisma.reportVersion.findMany({
      where: { orgId, signedAt: { gte: since }, OR: [{ verification: null }, { verification: { revokedAt: null } }] },
      select: { signedAt: true, releases: { select: { releasedAt: true }, orderBy: { releasedAt: "asc" }, take: 1 } },
    });
    let good = 0, total = 0, pending = 0; const taken: number[] = [];
    for (const r of reports) {
      const first = r.releases[0]?.releasedAt;
      if (first) { const m = (first.getTime() - r.signedAt.getTime()) / 60_000; taken.push(m); total++; if (m <= RELEASE_TAT.minutes) good++; }
      else if (now.getTime() - r.signedAt.getTime() > RELEASE_TAT.minutes * 60_000) total++;
      else pending++;
    }
    taken.sort((a, b) => a - b);
    const med = taken.length ? Math.round(taken[Math.floor((taken.length - 1) / 2)]! * 100) / 100 : null;
    const s = total ? good / total : null;
    return { id: "release_tat", kind: "release_tat", routeClass: "database", target: RELEASE_TAT.target, thresholdMinutes: RELEASE_TAT.minutes, samples: total, sli: s, status: s == null ? "NO_DATA" : s >= RELEASE_TAT.target ? "OK" : "BREACH", burn: null, alert: null, pendingInsideTarget: pending, medianMinutes: med };
  }

  /** Prometheus text format 0.0.4 of the whole SLO state. Labels: slo, class. Values are gauges (counters are not exposed: the process keeps one hour). */
  toPrometheus(lines: SloLine[]): string {
    const out: string[] = [];
    const g = (name: string, help: string, rows: [Record<string, string>, number | null][]) => {
      out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
      for (const [labels, v] of rows) if (v != null && Number.isFinite(v)) out.push(`${name}{${Object.entries(labels).map(([k, x]) => `${k}="${x}"`).join(",")}} ${v}`);
    };
    const lab = (l: SloLine) => ({ slo: l.id, class: l.routeClass, kind: l.kind });
    g("kiorly_lab_slo_target", "SLO objective as a ratio (proposal, not validated by load test)", lines.map((l) => [lab(l), l.target]));
    g("kiorly_lab_slo_sli", "Current service level indicator as a ratio over the retained window (last hour in this process; last window for release_tat)", lines.map((l) => [lab(l), l.sli]));
    g("kiorly_lab_slo_samples", "Observations behind the indicator", lines.map((l) => [lab(l), l.samples]));
    g("kiorly_lab_slo_breach", "1 when the indicator is below its target, 0 when met; absent when there is no data", lines.map((l) => [lab(l), l.status === "NO_DATA" ? null : l.status === "BREACH" ? 1 : 0]));
    g("kiorly_lab_slo_burn_rate", "Error budget burn rate (1 = sustainable) per window", lines.flatMap((l) => (l.burn ? (["m5", "m30", "h1"] as const).map((w): [Record<string, string>, number] => [{ ...lab(l), window: w }, l.burn![w]]) : [])));
    g("kiorly_lab_slo_alert", "2 = PAGE, 1 = TICKET, 0 = none (multi-window burn-rate rule)", lines.map((l) => [lab(l), l.alert ? (l.alert.severity === "PAGE" ? 2 : l.alert.severity === "TICKET" ? 1 : 0) : null]));
    return out.join("\n") + "\n";
  }
}
