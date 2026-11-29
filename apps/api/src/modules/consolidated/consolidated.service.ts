import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { MessagingAdapter } from "../../adapters/messaging.adapter";
import { StorageAdapter } from "../../adapters/storage.adapter";
import { appConfig } from "../../config/app-config";
import { D } from "../../common/db";
import { INACTIVE_RESULT_STATUSES } from "../../common/result-status";
import { PrismaService } from "../../prisma/prisma.service";
import { toCsv } from "../business/exports.service";

const DAY = 86_400_000;
export type Freq = "DAILY" | "WEEKLY" | "MONTHLY";
/** The period a scheduled run covers: the last full day, ISO week (Mon-Sun) or calendar month before `at`, in UTC. Pure. */
export function previousPeriod(freq: Freq, at: Date): { from: Date; to: Date } {
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  if (freq === "DAILY") return { from: new Date(day.getTime() - DAY), to: day };
  if (freq === "WEEKLY") { const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY); return { from: new Date(monday.getTime() - 7 * DAY), to: monday }; }
  const first = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  return { from: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1)), to: first };
}
/** The next time a schedule is due after `at`: the next midnight (daily), next Monday (weekly) or first of the month (monthly), UTC. Pure. */
export function nextRun(freq: Freq, at: Date): Date {
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  if (freq === "DAILY") return new Date(day.getTime() + DAY);
  if (freq === "WEEKLY") return new Date(day.getTime() + (((8 - day.getUTCDay()) % 7) || 7) * DAY);
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
}

export interface BranchRow { labId: string; branch: string; orders: number; testsOrdered: number; specimensCollected: number; specimensRejected: number; resultsReleased: number; reportsSigned: number; invoiced: number; collected: number; criticalAlerts: number; medianTatMinutes: number | null }
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2); };

/** Multi-branch consolidated reporting (ADR-090): one row per branch plus totals, from persisted facts. A user restricted to some branches sees only those. */
@Injectable()
export class ConsolidatedService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ConsolidatedService.name);
  private timer?: NodeJS.Timeout;
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(StorageAdapter) private readonly storage: StorageAdapter, @Inject(MessagingAdapter) private readonly messaging: MessagingAdapter) {}
  onModuleInit() { if (appConfig.timersEnabled()) { this.timer = setInterval(() => void this.runDue().catch((e) => this.log.error(`scheduled export failed: ${(e as Error).message}`)), 10 * 60_000); this.timer.unref(); } }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async consolidated(orgId: string, labIds: string[], from: Date, to: Date) {
    const labs = await this.prisma.lab.findMany({ where: { orgId, ...(labIds.length ? { id: { in: labIds } } : {}) }, orderBy: { name: "asc" } });
    const p = this.prisma;
    const rows: BranchRow[] = [];
    for (const lab of labs) {
      const range = { gte: from, lt: to };
      const [orders, items, collected, rejected, released, signed, inv, paid, crit, tatOrders] = await Promise.all([
        p.labOrder.count({ where: { orgId, labId: lab.id, createdAt: range, status: { not: "CANCELLED" } } }),
        p.orderItem.count({ where: { order: { orgId, labId: lab.id, createdAt: range }, status: { not: "CANCELLED" } } }),
        p.specimen.count({ where: { orgId, labId: lab.id, collectedAt: range } }),
        p.specimen.count({ where: { orgId, labId: lab.id, collectedAt: range, status: "REJECTED" } }),
        p.result.count({ where: { orgId, specimen: { labId: lab.id }, releasedAt: range, status: { notIn: INACTIVE_RESULT_STATUSES } } }),
        p.reportVersion.count({ where: { orgId, order: { labId: lab.id }, signedAt: range } }),
        p.invoice.aggregate({ where: { orgId, labId: lab.id, createdAt: range, status: { not: "VOID" } }, _sum: { total: true } }),
        p.payment.aggregate({ where: { orgId, labId: lab.id, createdAt: range, status: "SUCCEEDED" }, _sum: { amount: true } }),
        p.criticalAlert.count({ where: { orgId, notifiedAt: range, result: { specimen: { labId: lab.id } } } }),
        p.labOrder.findMany({ where: { orgId, labId: lab.id, createdAt: range, reports: { some: { releases: { some: {} } } } }, select: { createdAt: true, reports: { select: { releases: { select: { releasedAt: true }, orderBy: { releasedAt: "asc" }, take: 1 } }, orderBy: { version: "asc" }, take: 1 } }, take: 2000 }),
      ]);
      const tat = tatOrders.map((o) => { const r = o.reports[0]?.releases[0]?.releasedAt; return r ? (r.getTime() - o.createdAt.getTime()) / 60_000 : null; }).filter((x): x is number => x != null);
      rows.push({ labId: lab.id, branch: lab.name, orders, testsOrdered: items, specimensCollected: collected, specimensRejected: rejected, resultsReleased: released, reportsSigned: signed, invoiced: D(inv._sum.total ?? 0), collected: D(paid._sum.amount ?? 0), criticalAlerts: crit, medianTatMinutes: median(tat) });
    }
    const sum = (k: keyof BranchRow) => rows.reduce((a, r) => a + (r[k] as number), 0);
    const totals = { orders: sum("orders"), testsOrdered: sum("testsOrdered"), specimensCollected: sum("specimensCollected"), specimensRejected: sum("specimensRejected"), resultsReleased: sum("resultsReleased"), reportsSigned: sum("reportsSigned"), invoiced: Math.round(sum("invoiced") * 100) / 100, collected: Math.round(sum("collected") * 100) / 100, criticalAlerts: sum("criticalAlerts"), medianTatMinutes: median(rows.map((r) => r.medianTatMinutes).filter((x): x is number => x != null)) };
    return { period: { from, to }, branches: rows, totals, note: "Median turnaround is the median of the per-branch medians in the totals row. Figures come from persisted records only." };
  }
  csv(rep: Awaited<ReturnType<ConsolidatedService["consolidated"]>>): string {
    const h = ["branch", "orders", "tests_ordered", "specimens_collected", "specimens_rejected", "results_released", "reports_signed", "invoiced", "collected", "critical_alerts", "median_tat_minutes"];
    const line = (name: string, r: Omit<BranchRow, "labId" | "branch">) => [name, r.orders, r.testsOrdered, r.specimensCollected, r.specimensRejected, r.resultsReleased, r.reportsSigned, r.invoiced, r.collected, r.criticalAlerts, r.medianTatMinutes];
    return toCsv(h, [...rep.branches.map((b) => line(b.branch, b)), line("TOTAL", rep.totals)]);
  }

  // ---- scheduled export
  async schedule(u: AuthUser, b: { name: string; frequency: Freq; recipients: string[] }) {
    const s = await this.prisma.scheduledReport.create({ data: { orgId: u.orgId, name: b.name, kind: "CONSOLIDATED", frequency: b.frequency, recipients: [...new Set(b.recipients.map((e) => e.toLowerCase()))], nextRunAt: nextRun(b.frequency, new Date()), createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "scheduled_report.create", entityType: "ScheduledReport", entityId: s.id, meta: { frequency: b.frequency, recipients: s.recipients.length } });
    return s;
  }
  list(orgId: string) { return this.prisma.scheduledReport.findMany({ where: { orgId }, include: { runs: { orderBy: { ranAt: "desc" }, take: 5 } }, orderBy: { createdAt: "desc" } }); }
  async setActive(u: AuthUser, id: string, active: boolean) {
    if (!(await this.prisma.scheduledReport.findFirst({ where: { id, orgId: u.orgId } }))) throw new NotFoundException({ code: "SCHEDULE_NOT_FOUND" });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: active ? "scheduled_report.resume" : "scheduled_report.pause", entityType: "ScheduledReport", entityId: id });
    return this.prisma.scheduledReport.update({ where: { id }, data: { active } });
  }
  /** Runs every due schedule: builds the CSV for the previous period, stores it, records hash and row count, and tells the recipients a file is ready (the message carries no data; the file is downloaded by signing in). One run per schedule per period (idempotent). */
  async runDue(now = new Date(), only?: { orgId: string }) {
    const due = await this.prisma.scheduledReport.findMany({ where: { active: true, nextRunAt: { lte: now }, ...(only ? { orgId: only.orgId } : {}) } });
    let runs = 0;
    for (const s of due) {
      const { from, to } = previousPeriod(s.frequency, now);
      if (await this.prisma.reportExportRun.findFirst({ where: { scheduleId: s.id, periodFrom: from, periodTo: to }, select: { id: true } })) { await this.prisma.scheduledReport.update({ where: { id: s.id }, data: { nextRunAt: nextRun(s.frequency, now) } }); continue; }
      const rep = await this.consolidated(s.orgId, [], from, to);
      const data = Buffer.from(this.csv(rep), "utf8");
      const key = `exports/${s.orgId}/${s.id}/${from.toISOString().slice(0, 10)}_${to.toISOString().slice(0, 10)}.csv`;
      await this.storage.put(key, data);
      let notified = 0;
      for (const to_ of s.recipients) { try { await this.messaging.send({ orgId: s.orgId, channel: "EMAIL", purpose: "REPORT_EXPORT", recipientRef: to_, templateId: "TODO_NEEDS_HUMAN_REPORT_EXPORT", params: { name: s.name, period: `${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}` }, relatedType: "ScheduledReport", relatedId: s.id }); notified++; } catch { /* one bad address never blocks the file */ } }
      const run = await this.prisma.reportExportRun.create({ data: { orgId: s.orgId, scheduleId: s.id, periodFrom: from, periodTo: to, rows: rep.branches.length + 1, sha256: createHash("sha256").update(data).digest("hex"), storageKey: key, notified } });
      await this.prisma.scheduledReport.update({ where: { id: s.id }, data: { lastRunAt: now, nextRunAt: nextRun(s.frequency, now) } });
      await this.audit.record({ orgId: s.orgId, actorId: null, action: "scheduled_report.run", entityType: "ScheduledReport", entityId: s.id, meta: { runId: run.id, rows: run.rows, notified } });
      runs++;
    }
    return { runs };
  }
  async download(orgId: string, runId: string) {
    const r = await this.prisma.reportExportRun.findFirst({ where: { id: runId, orgId } });
    if (!r) throw new NotFoundException({ code: "RUN_NOT_FOUND" });
    const data = await this.storage.get(r.storageKey);
    if (createHash("sha256").update(data).digest("hex") !== r.sha256) throw new ConflictException({ code: "EXPORT_INTEGRITY_FAILED" });
    return { data, name: r.storageKey.split("/").pop()! };
  }
  parse(from?: string, to?: string) {
    const t = to ? new Date(to) : new Date(Date.now() + 1000), f = from ? new Date(from) : new Date(t.getTime() - 30 * DAY);
    if (Number.isNaN(+f) || Number.isNaN(+t) || f >= t) throw new BadRequestException({ code: "PERIOD_INVALID" });
    if (t.getTime() - f.getTime() > 366 * DAY) throw new BadRequestException({ code: "PERIOD_TOO_LONG" });
    return { from: f, to: t };
  }
}
