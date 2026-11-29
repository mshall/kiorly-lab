import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import type { LabOrder, Result } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { MessagingAdapter } from "../../adapters/messaging.adapter";
import { appConfig } from "../../config/app-config";
import type { Db } from "../../common/db";
import { OutboxService } from "../../outbox/outbox.service";
import { validateEvent } from "@kiorex/contracts";
import { PrismaService } from "../../prisma/prisma.service";
import { criticalWindowCap } from "../compliance/policy.rules";
import { OnCallService } from "./on-call.service";

/** Escalation chain: clinician + lab director first, then lab director again as ESCALATED, then the owner. */
const MAX_LEVEL = 2;

/**
 * KLCRIT01 — SAFETY PATH, never a flag and no config switch: every critical result raises an alert; an alert that is not
 * acknowledged within the rule's window escalates (timer job + sweepable in tests). Notifications never carry raw values.
 */
@Injectable()
export class CriticalService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CriticalService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingAdapter) private readonly messaging: MessagingAdapter,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(OnCallService) private readonly onCall: OnCallService,
  ) {}

  onModuleInit() {
    if (appConfig.timersEnabled()) {
      this.timer = setInterval(() => void this.sweep().catch((e) => this.log.error(`critical sweep failed: ${(e as Error).message}`)), 30_000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Called inside the result-entry transaction when a result is CRITICAL_LOW/HIGH. */
  async raise(db: Db, result: Pick<Result, "id" | "orgId" | "analyteId">, order: Pick<LabOrder, "id" | "orderNumber" | "referringDoctorPhone" | "referringDoctorRef">) {
    const rule = await db.criticalRule.findFirst({ where: { orgId: result.orgId, analyteId: result.analyteId, active: true } });
    const tenant = await db.tenant.findUnique({ where: { id: result.orgId }, select: { marketCode: true } });
    const cap = tenant ? await criticalWindowCap(db, result.orgId, tenant.marketCode) : null; // L-P0-3: a market rule can only SHORTEN the window
    const minutes = Math.min(rule?.ackWithinMinutes ?? 30, cap ?? 1440);
    const now = new Date();
    const alert = await db.criticalAlert.create({
      data: { orgId: result.orgId, resultId: result.id, orderId: order.id, notifiedUserRef: order.referringDoctorPhone ?? order.referringDoctorRef ?? "lab-director", notifiedAt: now, ackDeadlineAt: new Date(now.getTime() + minutes * 60_000) },
    });
    await this.notify(db, result.orgId, alert.id, order, "CRITICAL_ALERT", 0);
    await this.audit.record({ orgId: result.orgId, actorId: null, action: "critical.raised", entityType: "CriticalAlert", entityId: alert.id, meta: { resultId: result.id, ackWithinMinutes: minutes } }, db);
    return alert;
  }

  /** Alert the ordering clinician (when reachable) and the lab director(s). TODO_NEEDS_HUMAN templates (NH-LB-018); no values in params. */
  private async notify(db: Db, orgId: string, alertId: string, order: Pick<LabOrder, "id" | "orderNumber" | "referringDoctorPhone" | "referringDoctorRef">, purpose: "CRITICAL_ALERT" | "CRITICAL_ESCALATION", level: number) {
    const params = { orderNumber: order.orderNumber ?? order.id, alertId, level };
    const recipients: { ref: string; channel: "WHATSAPP" | "SMS" | "PUSH" | "VOICE" }[] = [];
    if (purpose === "CRITICAL_ALERT" && (order.referringDoctorPhone || order.referringDoctorRef)) recipients.push({ ref: (order.referringDoctorPhone ?? order.referringDoctorRef)!, channel: "WHATSAPP" });
    // SMS as the safety net for an unanswered WhatsApp: the same non-clinical template (order number only, never a result value)
    if (purpose === "CRITICAL_ALERT" && order.referringDoctorPhone) recipients.push({ ref: order.referringDoctorPhone, channel: "SMS" });
    const roles = level >= 2 ? ["OWNER"] : ["LAB_DIRECTOR"];
    const staff = await db.staffUser.findMany({ where: { orgId, role: { in: roles as never }, active: true } });
    for (const s of staff) recipients.push({ ref: s.id, channel: "PUSH" });
    for (const r of recipients) {
      await this.messaging.send({ orgId, channel: r.channel, purpose, recipientRef: r.ref, templateId: purpose === "CRITICAL_ALERT" ? "TODO_NEEDS_HUMAN_CRITICAL_ALERT" : "TODO_NEEDS_HUMAN_CRITICAL_ESCALATION", params, relatedType: "CriticalAlert", relatedId: alertId }, db);
    }
    // ADR-083: the lab's on-call contacts (empty by default: behaviour unchanged until a lab adds some)
    await this.onCall.alertContacts(db, orgId, alertId, params, level, purpose);
  }

  list(orgId: string, status?: string) {
    return this.prisma.criticalAlert.findMany({
      where: { orgId, ...(status ? { status: status as never } : { status: { in: ["OPEN", "ESCALATED"] } }) },
      include: { result: { select: { id: true, flag: true, analyte: { select: { code: true, nameEn: true } } } } }, orderBy: { ackDeadlineAt: "asc" }, take: 200,
    });
  }

  /** Stores the (trimmed, <=500 chars) read-back note on the alert itself. First acknowledger wins; a replay throws 409 and changes nothing. The note is audited as hasNote only and never sent in notifications. */
  async acknowledge(u: AuthUser, id: string, note?: string) {
    const readBackNote = note?.trim().slice(0, 500) || null;
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.criticalAlert.findFirst({ where: { id, orgId: u.orgId } });
      if (!a) throw new NotFoundException({ code: "ALERT_NOT_FOUND" });
      const won = await tx.criticalAlert.updateMany({ where: { id, orgId: u.orgId, status: { in: ["OPEN", "ESCALATED"] } }, data: { status: "ACKNOWLEDGED", acknowledgedBy: u.staffId, acknowledgedAt: new Date(), readBackNote } });
      if (won.count === 0) throw new ConflictException({ code: "ALERT_ALREADY_ACKNOWLEDGED" });
      const out = await tx.criticalAlert.findUniqueOrThrow({ where: { id } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "critical.acknowledged", entityType: "CriticalAlert", entityId: id, meta: { late: a.status === "ESCALATED", hasNote: Boolean(readBackNote) } }, tx);
      return out;
    });
  }

  /**
   * LabCriticalAcknowledged (contracts 1.18.0): the ordering doctor acknowledged the critical result in the Clinic; Kiorex relays it. Fail safe: the alert must be this
   * organisation's AND the event must name the same order (the lab order id, or the electronic order it was created from). Anything that does not match is NOT acknowledged
   * (404) and escalation continues. The event carries no values; the acknowledging doctor's id, channel and time are recorded as the acknowledger. Replays change nothing.
   */
  async acknowledgeFromIssuer(orgId: string, env: { eventId?: string; type?: string; data?: Record<string, any> }) {
    const v = validateEvent("LabCriticalAcknowledged", { aggregateType: "CriticalAlert", aggregateId: String(env.data?.alertId ?? ""), target: "KIOREX", occurredAt: new Date().toISOString(), eventId: "x", ...env, type: "LabCriticalAcknowledged" });
    if (!v.valid) throw new BadRequestException({ code: "EVENT_CONTRACT_VIOLATION", errors: v.errors });
    const d = env.data!;
    if (!d.orderId && !d.labOrderId) throw new BadRequestException({ code: "ORDER_REFERENCE_REQUIRED", message: "the acknowledgement must name the order it is about" });
    const a = await this.prisma.criticalAlert.findFirst({ where: { id: d.alertId, orgId } });
    const notFound = () => new NotFoundException({ code: "CRITICAL_ALERT_NOT_FOUND" });
    if (!a) throw notFound();
    if (d.orderId && a.orderId !== d.orderId) throw notFound();
    if (d.labOrderId) {
      const lo = a.orderId ? await this.prisma.labOrder.findFirst({ where: { id: a.orderId, orgId }, select: { electronicOrderId: true } }) : null;
      const eo = lo?.electronicOrderId ? await this.prisma.electronicLabOrder.findFirst({ where: { id: lo.electronicOrderId, orgId }, select: { rootOrderId: true } }) : null;
      if (!eo || eo.rootOrderId !== String(d.labOrderId).replace(/:v\d+$/, "")) throw notFound();
    }
    if (a.status === "ACKNOWLEDGED") return { acknowledged: true, duplicate: true };
    const by = `issuer:${String(d.clinicId).slice(0, 60)}:${String(d.acknowledgedBy.id).slice(0, 60)}`;
    const at = new Date(d.acknowledgedAt);
    const won = await this.prisma.criticalAlert.updateMany({ where: { id: a.id, orgId, status: { in: ["OPEN", "ESCALATED"] } }, data: { status: "ACKNOWLEDGED", acknowledgedBy: by, acknowledgedAt: Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60_000 ? new Date() : at } });
    if (won.count === 0) return { acknowledged: true, duplicate: true };
    await this.audit.record({ orgId, actorId: null, action: "critical.acknowledged_by_issuer", entityType: "CriticalAlert", entityId: a.id, meta: { late: a.status === "ESCALATED", channel: d.channel, role: d.acknowledgedBy.role ?? null, eventId: env.eventId ?? null } });
    return { acknowledged: true, duplicate: false };
  }

  /**
   * Timer job body (also invoked directly by the stop-ship timer test): every OPEN/ESCALATED alert past its deadline escalates one level
   * and gets a fresh acknowledgement window of the same length.
   */
  async sweep(now = new Date(), only: { orgId?: string } = {}): Promise<{ escalated: number }> {
    const due = await this.prisma.criticalAlert.findMany({ where: { ...(only.orgId ? { orgId: only.orgId } : {}), status: { in: ["OPEN", "ESCALATED"] }, ackDeadlineAt: { lte: now }, escalationLevel: { lt: MAX_LEVEL } }, include: { result: true } });
    let escalated = 0;
    for (const a of due) {
      await this.prisma.$transaction(async (tx) => {
        const fresh = await tx.criticalAlert.findUnique({ where: { id: a.id } });
        if (!fresh || !["OPEN", "ESCALATED"].includes(fresh.status) || fresh.ackDeadlineAt > now) return;
        const rule = await tx.criticalRule.findFirst({ where: { orgId: a.orgId, analyteId: a.result.analyteId, active: true } });
        const minutes = rule?.ackWithinMinutes ?? 30;
        const level = fresh.escalationLevel + 1;
        const order = a.orderId ? await tx.labOrder.findUnique({ where: { id: a.orderId } }) : null;
        const target = await tx.staffUser.findFirst({ where: { orgId: a.orgId, role: level >= 2 ? "OWNER" : "LAB_DIRECTOR", active: true } });
        await tx.criticalAlert.update({ where: { id: a.id }, data: { status: "ESCALATED", escalatedAt: now, escalationLevel: level, escalatedToUserId: target?.id ?? null, ackDeadlineAt: new Date(now.getTime() + minutes * 60_000) } });
        if (order) await this.notify(tx, a.orgId, a.id, order, "CRITICAL_ESCALATION", level);
        await this.audit.record({ orgId: a.orgId, actorId: null, action: "critical.escalated", entityType: "CriticalAlert", entityId: a.id, meta: { level } }, tx);
        await this.outbox.enqueue({ orgId: a.orgId, type: "LabCriticalEscalated", aggregateType: "CriticalAlert", aggregateId: a.id, data: { alertId: a.id, orderId: a.orderId, level }, eventId: `evt_crit_${a.id}_${level}` }, tx);
        escalated++;
      });
    }
    try { await this.onCall.scanFailedDeliveries(only.orgId); } catch (e) { this.log.error(`failed-delivery scan failed: ${(e as Error).message}`); }
    return { escalated };
  }

  /** A person escalates now instead of waiting for the window (one level up, same rules as the timer). Authorised users only (controller). */
  async escalateNow(u: AuthUser, id: string) {
    const a = await this.prisma.criticalAlert.findFirst({ where: { id, orgId: u.orgId } });
    if (!a) throw new NotFoundException({ code: "ALERT_NOT_FOUND" });
    if (!["OPEN", "ESCALATED"].includes(a.status)) throw new ConflictException({ code: "ALERT_NOT_OPEN", status: a.status });
    if (a.escalationLevel >= MAX_LEVEL) throw new ConflictException({ code: "ALREADY_AT_TOP_LEVEL" });
    await this.prisma.criticalAlert.update({ where: { id }, data: { ackDeadlineAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "critical.escalate_now", entityType: "CriticalAlert", entityId: id, meta: { from: a.escalationLevel } });
    await this.sweep(new Date(Date.now() + 5), { orgId: u.orgId });
    return this.prisma.criticalAlert.findUniqueOrThrow({ where: { id } });
  }
}
