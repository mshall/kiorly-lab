import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import type { ManualEscalationMethod, ManualEscalationOutcome, OnCallChannel, OutageKind } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { MessagingAdapter } from "../../adapters/messaging.adapter";
import type { Db } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { CommsHubService, SAFETY_DELIVERY_TIMEOUT_MS } from "../../comms-hub/comms-hub.service";

/** Whether a contact is on call at `at` (UTC). Pure and tested. Empty days = every day; both hours null = all day; end <= start wraps midnight. */
export function isOnCallNow(c: { daysOfWeek: number[]; startHour: number | null; endHour: number | null }, at: Date): boolean {
  const day = at.getUTCDay(), hour = at.getUTCHours();
  const inWindow = (d: number, h: number) => c.startHour == null || c.endHour == null || (c.endHour > c.startHour ? h >= c.startHour && h < c.endHour : h >= c.startHour || h < c.endHour);
  if (c.startHour == null || c.endHour == null || c.endHour > c.startHour) return (c.daysOfWeek.length === 0 || c.daysOfWeek.includes(day)) && inWindow(day, hour);
  // wrapping window: the evening part belongs to the listed day, the morning part to the day before
  const prev = (day + 6) % 7;
  return (hour >= c.startHour && (c.daysOfWeek.length === 0 || c.daysOfWeek.includes(day))) || (hour < c.endHour && (c.daysOfWeek.length === 0 || c.daysOfWeek.includes(prev)));
}

const mask = (ref: string) => (ref.length <= 4 ? "***" : `${ref.slice(0, 3)}***${ref.slice(-2)}`);
const CRIT_PURPOSES = ["CRITICAL_ALERT", "CRITICAL_ESCALATION"] as const;

/**
 * ADR-083 (L-P0-5): critical-result fallback. On-call contacts, a manual escalation record, a declared outage record and failed-delivery handling.
 * SAFETY PATH: nothing here reads a plan, a payment state, a feature flag or any AI output. Notifications carry the order number only, never a result value.
 */
@Injectable()
export class OnCallService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingAdapter) private readonly messaging: MessagingAdapter,
    @Optional() @Inject(CommsHubService) hub?: CommsHubService,
  ) {
    // ADR-101: a hub refusal or expiry of a critical request is "not delivered" at that level: record the issue and alert on-call now, not at the next scan
    if (hub) hub.onSafetyFailure = (orgId) => this.scanFailedDeliveries(orgId);
  }

  // ---- contacts
  async list(orgId: string, reveal: boolean) {
    const rows = await this.prisma.onCallContact.findMany({ where: { orgId }, orderBy: [{ level: "asc" }, { createdAt: "asc" }] });
    return rows.map((c) => ({ ...c, phone: c.phone == null ? null : reveal ? c.phone : mask(c.phone), onCallNow: c.active && isOnCallNow(c, new Date()) }));
  }

  async create(u: AuthUser, b: { name: string; roleLabel: string; phone?: string; staffId?: string; channels: OnCallChannel[]; level: number; daysOfWeek?: number[]; startHour?: number | null; endHour?: number | null }) {
    if (!b.phone && !b.staffId) throw new BadRequestException({ code: "CONTACT_NOT_REACHABLE", message: "a phone number or a staff member is required" });
    if (b.staffId && !(await this.prisma.staffUser.findFirst({ where: { id: b.staffId, orgId: u.orgId, active: true }, select: { id: true } }))) throw new NotFoundException({ code: "STAFF_NOT_FOUND" });
    if ((b.startHour == null) !== (b.endHour == null)) throw new BadRequestException({ code: "HOURS_BOTH_OR_NONE" });
    const c = await this.prisma.onCallContact.create({ data: { orgId: u.orgId, name: b.name, roleLabel: b.roleLabel, phone: b.phone, staffId: b.staffId, channels: [...new Set(b.channels)], level: b.level, daysOfWeek: [...new Set(b.daysOfWeek ?? [])].sort(), startHour: b.startHour ?? null, endHour: b.endHour ?? null, createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "oncall.create", entityType: "OnCallContact", entityId: c.id, meta: { level: c.level, channels: c.channels } });
    return c;
  }

  async setActive(u: AuthUser, id: string, active: boolean) {
    const c = await this.prisma.onCallContact.findFirst({ where: { id, orgId: u.orgId } });
    if (!c) throw new NotFoundException({ code: "CONTACT_NOT_FOUND" });
    const out = await this.prisma.onCallContact.update({ where: { id }, data: { active } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: active ? "oncall.activate" : "oncall.deactivate", entityType: "OnCallContact", entityId: id });
    return out;
  }

  /** Contacts alerted at escalation level `level` (their own level <= it) who are on call at `at`. */
  async contactsFor(db: Db, orgId: string, level: number, at = new Date()) {
    const rows = await db.onCallContact.findMany({ where: { orgId, active: true, level: { lte: level } } });
    return rows.filter((c) => isOnCallNow(c, at));
  }

  /** Alerts the on-call contacts through every channel they chose. Order number only. Returns how many messages were attempted. */
  async alertContacts(db: Db, orgId: string, alertId: string, params: Record<string, string | number>, level: number, purpose: "CRITICAL_ALERT" | "CRITICAL_ESCALATION", skipRefs: ReadonlySet<string> = new Set()) {
    let n = 0;
    for (const c of await this.contactsFor(db, orgId, level)) {
      for (const ch of c.channels) {
        const ref = ch === "PUSH" ? c.staffId : c.phone;
        if (!ref || skipRefs.has(`${ch}|${ref}`)) continue;
        await this.messaging.send({ orgId, channel: ch, purpose, recipientRef: ref, templateId: purpose === "CRITICAL_ALERT" ? "TODO_NEEDS_HUMAN_CRITICAL_ALERT" : "TODO_NEEDS_HUMAN_CRITICAL_ESCALATION", params: { ...params, oncall: 1 }, relatedType: "CriticalAlert", relatedId: alertId, recipientKind: "STAFF" }, db); // the lab's own on-call people
        n++;
      }
    }
    return n;
  }

  // ---- manual escalation (append-only)
  async recordManual(u: AuthUser, alertId: string, b: { method: ManualEscalationMethod; outcome: ManualEscalationOutcome; contactId?: string; note?: string }) {
    const a = await this.prisma.criticalAlert.findFirst({ where: { id: alertId, orgId: u.orgId } });
    if (!a) throw new NotFoundException({ code: "ALERT_NOT_FOUND" });
    if (b.contactId && !(await this.prisma.onCallContact.findFirst({ where: { id: b.contactId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "CONTACT_NOT_FOUND" });
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.criticalManualEscalation.create({ data: { orgId: u.orgId, alertId, contactId: b.contactId, method: b.method, outcome: b.outcome, note: b.note?.slice(0, 300), by: u.staffId } });
      // a person has taken the alert into their own hands: failed deliveries of this alert are resolved (the alert itself still needs a read-back acknowledgement)
      await tx.criticalDeliveryIssue.updateMany({ where: { orgId: u.orgId, alertId, status: "OPEN" }, data: { status: "RESOLVED", resolvedAt: new Date(), resolvedBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "critical.manual_escalation", entityType: "CriticalAlert", entityId: alertId, meta: { method: b.method, outcome: b.outcome } }, tx);
      return r;
    });
    return row;
  }
  listManual(orgId: string, alertId: string) { return this.prisma.criticalManualEscalation.findMany({ where: { orgId, alertId }, orderBy: { at: "asc" } }); }

  // ---- failed delivery
  /**
   * Finds critical notifications that FAILED, records an issue per attempt, and alerts the on-call contacts at once through their own channels (a failed WhatsApp must
   * never be the end of the chain). Idempotent per attempt. Returns the issues created.
   */
  async scanFailedDeliveries(orgId?: string, now = new Date()): Promise<number> {
    // ADR-101: a critical notification handed to the Kiorex hub with no CommunicationDelivered within the safety timeout counts as not delivered (never as acknowledged)
    await this.prisma.notificationAttempt.updateMany({ where: { ...(orgId ? { orgId } : {}), status: "SENT", purpose: { in: [...CRIT_PURPOSES] }, relatedType: "CriticalAlert", providerMessageId: { startsWith: "hub:" }, createdAt: { lt: new Date(now.getTime() - SAFETY_DELIVERY_TIMEOUT_MS) } }, data: { status: "FAILED", error: "HUB_NOT_DELIVERED_IN_TIME" } });
    const failed = await this.prisma.notificationAttempt.findMany({ where: { ...(orgId ? { orgId } : {}), status: "FAILED", purpose: { in: [...CRIT_PURPOSES] }, relatedType: "CriticalAlert", relatedId: { not: null } }, take: 200, orderBy: { createdAt: "desc" } });
    let created = 0;
    for (const f of failed) {
      if ((f.params as { deliveryFailed?: number } | null)?.deliveryFailed) continue; // a notice about a failure is not itself chased
      if (await this.prisma.criticalDeliveryIssue.findUnique({ where: { attemptId: f.id }, select: { id: true } })) continue;
      const alert = await this.prisma.criticalAlert.findUnique({ where: { id: f.relatedId! } });
      if (!alert || !["OPEN", "ESCALATED"].includes(alert.status)) continue;
      try {
        await this.prisma.criticalDeliveryIssue.create({ data: { orgId: f.orgId, alertId: alert.id, attemptId: f.id, channel: f.channel, recipientMasked: mask(f.recipientRef) } });
      } catch (e) { if ((e as { code?: string }).code === "P2002") continue; throw e; }
      created++;
      const order = alert.orderId ? await this.prisma.labOrder.findUnique({ where: { id: alert.orderId }, select: { id: true, orderNumber: true } }) : null;
      // every channel that already failed for this alert is skipped, so a dead number is not retried in a loop
      const dead = new Set((await this.prisma.notificationAttempt.findMany({ where: { orgId: f.orgId, relatedType: "CriticalAlert", relatedId: alert.id, status: "FAILED" }, select: { channel: true, recipientRef: true } })).map((x) => `${x.channel}|${x.recipientRef}`));
      await this.alertContacts(this.prisma, f.orgId, alert.id, { orderNumber: order?.orderNumber ?? alert.orderId ?? "", alertId: alert.id, level: alert.escalationLevel, deliveryFailed: 1 }, 2, "CRITICAL_ESCALATION", dead);
      await this.audit.record({ orgId: f.orgId, actorId: null, action: "critical.delivery_failed", entityType: "CriticalAlert", entityId: alert.id, meta: { channel: f.channel, attemptId: f.id } });
    }
    return created;
  }
  issues(orgId: string, status: "OPEN" | "RESOLVED" = "OPEN") { return this.prisma.criticalDeliveryIssue.findMany({ where: { orgId, status }, orderBy: { createdAt: "desc" }, take: 200 }); }

  // ---- outage fallback record
  async declareOutage(u: AuthUser, b: { kind: OutageKind; procedure: string }) {
    if (await this.prisma.criticalOutage.findFirst({ where: { orgId: u.orgId, endedAt: null }, select: { id: true } })) throw new ConflictException({ code: "OUTAGE_ALREADY_OPEN" });
    const o = await this.prisma.criticalOutage.create({ data: { orgId: u.orgId, kind: b.kind, procedure: b.procedure, declaredBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "critical.outage_declared", entityType: "CriticalOutage", entityId: o.id, meta: { kind: b.kind } });
    return o;
  }

  /** Closing needs a summary and every alert that was OPEN or ESCALATED during the outage to carry at least one manual escalation record: nothing critical may pass in silence. */
  async closeOutage(u: AuthUser, id: string, summary: string) {
    const o = await this.prisma.criticalOutage.findFirst({ where: { id, orgId: u.orgId } });
    if (!o) throw new NotFoundException({ code: "OUTAGE_NOT_FOUND" });
    if (o.endedAt) throw new ConflictException({ code: "OUTAGE_ALREADY_CLOSED" });
    const alerts = await this.prisma.criticalAlert.findMany({ where: { orgId: u.orgId, notifiedAt: { gte: o.startedAt } }, select: { id: true } });
    const covered = new Set((await this.prisma.criticalManualEscalation.findMany({ where: { orgId: u.orgId, alertId: { in: alerts.map((a) => a.id) } }, select: { alertId: true } })).map((m) => m.alertId));
    const open = alerts.filter((a) => !covered.has(a.id)).map((a) => a.id);
    if (open.length) throw new ConflictException({ code: "ALERTS_WITHOUT_MANUAL_ESCALATION", alertIds: open, message: "record a manual escalation for each critical alert raised during the outage" });
    const out = await this.prisma.criticalOutage.update({ where: { id }, data: { endedAt: new Date(), closedBy: u.staffId, summary } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "critical.outage_closed", entityType: "CriticalOutage", entityId: id, meta: { alerts: alerts.length } });
    return out;
  }
  outages(orgId: string) { return this.prisma.criticalOutage.findMany({ where: { orgId }, orderBy: { startedAt: "desc" }, take: 50 }); }
  async currentOutage(orgId: string) { return this.prisma.criticalOutage.findFirst({ where: { orgId, endedAt: null } }); }
}
