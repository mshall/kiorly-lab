import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { requestStats } from "@kiorly/engines";
import { apiStats } from "./process-stats";

const { median, pct } = requestStats;
import { SLI_DEFINITIONS } from "./kpi-definitions";

const mins = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;
const rate = (num: number, den: number) => (den === 0 ? null : Math.round((num / den) * 10_000) / 100);
export type Sli = { id: string; status: "MEASURED" | "NO_DATA" | "NOT_MEASURABLE_HERE"; value: Record<string, number | string | null>; sample: number; note?: string };

/** ADR-085: indicators of spec section 43, computed per organisation from persisted data (and process-local request statistics). Never extrapolated; empty windows say NO_DATA. */
@Injectable()
export class SliService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  definitions() { return SLI_DEFINITIONS; }

  async compute(orgId: string, windowHours = 24, now = new Date()) {
    const since = new Date(now.getTime() - windowHours * 3_600_000);
    const p = this.prisma;
    const out: Sli[] = [];
    const add = (id: string, value: Sli["value"], sample: number, note?: string) => out.push({ id, status: sample > 0 || Object.values(value).some((v) => typeof v === "number" && v > 0) ? "MEASURED" : "NO_DATA", value, sample, ...(note ? { note } : {}) });
    const windowMin = Math.min(60, windowHours * 60);
    const orders = apiStats.summary((k) => k === "POST /orders", windowMin);
    add("order_creation_success", { successRatePercent: orders.successRate == null ? null : orders.successRate * 100, serverErrors: orders.serverErrors }, orders.requests, "process-local, last " + windowMin + " minutes");
    const appts = apiStats.summary((k) => k.startsWith("POST /appointments") && !k.includes(":id"), windowMin);
    add("appointment_booking_success", { successRatePercent: appts.successRate == null ? null : appts.successRate * 100, serverErrors: appts.serverErrors }, appts.requests, "process-local, last " + windowMin + " minutes");

    const [collected, rejected] = await Promise.all([p.specimen.count({ where: { orgId, collectedAt: { gte: since } } }), p.specimen.count({ where: { orgId, collectedAt: { gte: since }, status: "REJECTED" } })]);
    add("sample_registration_success", { successRatePercent: rate(collected - rejected, collected), rejected }, collected);

    const ev = await p.custodyEvent.findMany({ where: { orgId, type: { in: ["RECEIVED", "PROCESSING_STARTED"] }, occurredAt: { gte: new Date(since.getTime() - 7 * 86_400_000) } }, select: { specimenId: true, type: true, occurredAt: true } });
    const recv = new Map<string, Date>(); const lat: number[] = [];
    for (const e of ev.filter((x) => x.type === "RECEIVED")) recv.set(e.specimenId, e.occurredAt);
    for (const e of ev.filter((x) => x.type === "PROCESSING_STARTED" && x.occurredAt >= since)) { const r = recv.get(e.specimenId); if (r && e.occurredAt >= r) lat.push(mins(r, e.occurredAt)); }
    add("sample_processing_latency", { medianMinutes: median(lat), p90Minutes: pct(lat, 90) }, lat.length);

    const [msgs, failed, gws] = await Promise.all([p.analyzerMessage.count({ where: { orgId, receivedAt: { gte: since } } }), p.analyzerMessage.count({ where: { orgId, receivedAt: { gte: since }, status: "FAILED" } }), p.labGateway.findMany({ where: { orgId, status: "ACTIVE" }, select: { lastSeenAt: true, expiresAt: true } })]);
    const stale = gws.filter((g) => !g.lastSeenAt || now.getTime() - g.lastSeenAt.getTime() > 15 * 60_000 || g.expiresAt < now).length;
    add("analyzer_integration_availability", { parsedPercent: rate(msgs - failed, msgs), gatewaysNotSeen15min: stale, gateways: gws.length }, msgs + gws.length);
    add("equipment_communication_errors", { failedMessages: failed, staleOrExpiredGateways: stale }, msgs + gws.length);
    const [unmatched, partial] = await Promise.all([p.unmatchedResult.count({ where: { orgId, status: "OPEN" } }), p.analyzerMessage.count({ where: { orgId, receivedAt: { gte: since }, status: "PARTIAL" } })]);
    add("result_ingestion_failures", { openUnmatched: unmatched, failedMessages: failed, partialMessages: partial }, msgs + unmatched);

    const approved = await p.result.findMany({ where: { orgId, medicalValidatedAt: { gte: since } }, select: { enteredAt: true, medicalValidatedAt: true } });
    const al = approved.filter((r) => r.medicalValidatedAt).map((r) => mins(r.enteredAt, r.medicalValidatedAt!));
    add("result_approval_latency", { medianMinutes: median(al), p90Minutes: pct(al, 90) }, al.length);

    const [signed, released, ready, readyFailed] = await Promise.all([
      p.reportVersion.count({ where: { orgId, signedAt: { gte: since }, OR: [{ verification: null }, { verification: { revokedAt: null } }] } }),
      p.reportVersion.count({ where: { orgId, signedAt: { gte: since }, releases: { some: {} }, OR: [{ verification: null }, { verification: { revokedAt: null } }] } }),
      p.notificationAttempt.count({ where: { orgId, purpose: "RESULT_READY", createdAt: { gte: since } } }),
      p.notificationAttempt.count({ where: { orgId, purpose: "RESULT_READY", createdAt: { gte: since }, status: "FAILED" } }),
    ]);
    add("report_release_success", { releasedPercent: rate(released, signed), notificationDeliveredPercent: rate(ready - readyFailed, ready) }, signed + ready);

    const alerts = await p.criticalAlert.findMany({ where: { orgId, notifiedAt: { gte: since } }, select: { notifiedAt: true, acknowledgedAt: true, escalationLevel: true, status: true } });
    const ackM = alerts.filter((a) => a.acknowledgedAt).map((a) => mins(a.notifiedAt, a.acknowledgedAt!));
    add("critical_ack_latency", { medianMinutes: median(ackM), p90Minutes: pct(ackM, 90), acknowledgedWithoutEscalationPercent: rate(alerts.filter((a) => a.acknowledgedAt && a.escalationLevel === 0).length, alerts.length), open: alerts.filter((a) => a.status !== "ACKNOWLEDGED" && a.status !== "CLOSED").length }, alerts.length);
    const [critFailed, issuesOpen] = await Promise.all([p.notificationAttempt.count({ where: { orgId, purpose: { in: ["CRITICAL_ALERT", "CRITICAL_ESCALATION"] }, status: "FAILED", createdAt: { gte: since } } }), p.criticalDeliveryIssue.count({ where: { orgId, status: "OPEN" } })]);
    add("failed_critical_notifications", { failedAttempts: critFailed, openDeliveryIssues: issuesOpen }, critFailed + issuesOpen + alerts.length);

    const hc = await p.homeCollection.groupBy({ by: ["status"], where: { orgId, slotStart: { gte: since } }, _count: true });
    const c = (s: string) => hc.find((x) => x.status === s)?._count ?? 0;
    const terminal = c("COLLECTED") + c("FAILED") + c("CANCELLED") + c("ABORTED_UNSAFE");
    add("home_collection_performance", { collectedPercentOfFinished: rate(c("COLLECTED"), terminal), collected: c("COLLECTED"), failed: c("FAILED"), cancelled: c("CANCELLED"), abortedUnsafe: c("ABORTED_UNSAFE") }, terminal);

    const man = await p.transportManifest.findMany({ where: { orgId, kind: { in: ["SEND_OUT"] }, receivedAt: { gte: since }, dispatchedAt: { not: null } }, select: { dispatchedAt: true, receivedAt: true } });
    const mh = man.map((m) => mins(m.dispatchedAt!, m.receivedAt!));
    add("reference_lab_performance", { medianMinutes: median(mh), p90Minutes: pct(mh, 90) }, mh.length);

    const [pay, payFailed] = await Promise.all([p.payment.count({ where: { orgId, createdAt: { gte: since } } }), p.payment.count({ where: { orgId, createdAt: { gte: since }, status: "FAILED" } })]);
    add("payment_failures", { failedPercent: rate(payFailed, pay), failed: payFailed }, pay);
    out.push({ id: "settlement_discrepancies", status: "NOT_MEASURABLE_HERE", value: {}, sample: 0, note: "the settlement statement is held by Kiorly; the Lab displays it and cannot compute discrepancies" });
    const [lines, varied] = await Promise.all([p.stockCountLine.count({ where: { orgId, countedQty: { not: null }, count: { createdAt: { gte: since } } } }), p.stockCountLine.count({ where: { orgId, NOT: { variance: null }, variance: { not: 0 }, count: { createdAt: { gte: since } } } })]);
    add("inventory_discrepancies", { linesWithVariance: varied, linesCounted: lines }, lines);

    const [pending, oldest, ob] = await Promise.all([p.outboxEvent.count({ where: { orgId, status: { not: "SENT" } } }), p.outboxEvent.findFirst({ where: { orgId, status: "PENDING" }, orderBy: { occurredAt: "asc" }, select: { occurredAt: true } }), p.outboxEvent.count({ where: { orgId, occurredAt: { gte: since } } })]);
    add("event_backlog", { notSent: pending, oldestPendingMinutes: oldest ? Math.round(mins(oldest.occurredAt, now)) : 0 }, ob + pending);
    const [obFailed, obRetried] = await Promise.all([p.outboxEvent.count({ where: { orgId, status: "FAILED" } }), p.outboxEvent.count({ where: { orgId, occurredAt: { gte: since }, attempts: { gte: 2 } } })]);
    add("synchronization_failures", { failed: obFailed, retriedInWindow: obRetried }, ob + obFailed);

    const all = apiStats.summary(() => true, windowMin);
    add("api_availability", { successRatePercent: all.successRate == null ? null : all.successRate * 100, serverErrors: all.serverErrors, uptimeMinutes: Math.round((Date.now() - apiStats.startedAt) / 60_000) }, all.requests, "this process only; not fleet or user-perceived availability");
    add("api_latency", { p50Ms: all.p50Ms, p95Ms: all.p95Ms, p99Ms: all.p99Ms }, all.requests, "this process only, last " + windowMin + " minutes; no load test has been run");
    return { orgId, windowHours, generatedAt: now.toISOString(), indicators: out, honesty: "Targets in /ops/sli/definitions are proposals and have not been validated by load or soak tests. Process-local indicators cover this API process only." };
  }

  /** Prometheus text exposition of the numeric values (labels: indicator, field). */
  toPrometheus(res: Awaited<ReturnType<SliService["compute"]>>): string {
    const lines = ["# HELP kiorly_lab_sli Laboratory service level indicator values (see /ops/sli/definitions)", "# TYPE kiorly_lab_sli gauge"];
    for (const i of res.indicators) for (const [k, v] of Object.entries(i.value)) if (typeof v === "number") lines.push(`kiorly_lab_sli{indicator="${i.id}",field="${k}"} ${v}`);
    return lines.join("\n") + "\n";
  }
}
