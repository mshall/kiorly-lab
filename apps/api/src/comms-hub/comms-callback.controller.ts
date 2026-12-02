import { Controller, HttpCode, Inject, Post, Req, UnauthorizedException, BadRequestException } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { commsClient } from "@kiorex/engines";
import type { Request } from "express";
import { Public } from "../auth/decorators";
import { AuditService } from "../audit/audit.service";
import { OnCallService } from "../modules/critical/on-call.service";
import { PrismaService } from "../prisma/prisma.service";
import { CommsHubService } from "./comms-hub.service";

/**
 * ADR-101 status callbacks from the Kiorex hub (`CommunicationDelivered`, `CommunicationRead`, `CommunicationFailed`, `CommunicationOptOutRecorded`).
 * Verified on the raw body with KIOREX_COMMS_CALLBACK_SECRETS (current, previous); without a configured secret every callback is refused (401).
 * Each event id is applied once (CommsCallbackReceipt). A failure on a critical notification is "not delivered" for that level: the attempt becomes FAILED and
 * the existing CriticalDeliveryIssue scan runs at once. It is never treated as an acknowledgement.
 */
@ApiTags("integration")
@Controller("webhooks/kiorex/communications")
export class CommsCallbackController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OnCallService) private readonly onCall: OnCallService,
  ) {}

  @Public() @Post() @HttpCode(200)
  async status(@Req() req: Request & { rawBody?: Buffer }) {
    const raw = req.rawBody?.toString("utf8") ?? "";
    const secrets = CommsHubService.callbackSecrets();
    const check = secrets.length ? commsClient.verifyCommsCallback({ secrets, rawBody: raw, headers: req.headers as Record<string, string> }) : { ok: false as const, reason: "missing_headers" as const };
    if (!check.ok) throw new UnauthorizedException({ code: "CALLBACK_REJECTED", reason: secrets.length ? check.reason : "not_configured" });
    const ev = commsClient.parseCommsStatusEvent(raw);
    if (!ev) throw new BadRequestException({ code: "CALLBACK_INVALID" });
    const orgId = typeof ev.data.orgId === "string" ? ev.data.orgId : null;
    try {
      await this.prisma.commsCallbackReceipt.create({ data: { eventId: ev.eventId.slice(0, 200), orgId, type: ev.type } });
    } catch {
      return { applied: false, duplicate: true };
    }
    const key = typeof ev.data.idempotencyKey === "string" ? ev.data.idempotencyKey : null;
    const row = orgId && key ? await this.prisma.commsOutbox.findUnique({ where: { orgId_idempotencyKey: { orgId, idempotencyKey: key } }, select: { id: true, attemptRef: true, dryRun: true, purpose: true } }) : null;
    if (ev.type === "CommunicationOptOutRecorded") {
      const d = ev.data as Record<string, unknown>;
      await this.prisma.commsOptOut.create({ data: { orgId, market: str(d.market), recipientRef: str(d.recipientRef), channel: str(d.channel) ?? "ALL", scope: str(d.scope) ?? "ALL_NON_ESSENTIAL", source: str(d.source) ?? "UNKNOWN", lifted: d.lifted === true, recordedAt: new Date(str(d.recordedAt) ?? Date.now()) } });
      if (orgId) await this.audit.record({ orgId, actorId: null, action: "comms.opt_out_recorded", entityType: "CommsOptOut", entityId: ev.eventId, meta: { channel: d.channel, scope: d.scope, lifted: d.lifted === true } });
      return { applied: true };
    }
    if (!row || row.dryRun || !row.attemptRef || !orgId) return { applied: false, unknown: true };
    if (ev.type === "CommunicationDelivered") {
      await this.prisma.notificationAttempt.updateMany({ where: { id: row.attemptRef, orgId, status: { in: ["QUEUED", "SENT"] } }, data: { status: "DELIVERED", deliveredAt: new Date(str(ev.data.deliveredAt) ?? Date.now()) } });
    } else if (ev.type === "CommunicationFailed") {
      await this.prisma.notificationAttempt.updateMany({ where: { id: row.attemptRef, orgId, status: { in: ["QUEUED", "SENT"] } }, data: { status: "FAILED", error: `HUB_${str(ev.data.failureCode) ?? "FAILED"}`.slice(0, 200) } });
      const dead = Array.isArray(ev.data.deadDeviceRefs) ? (ev.data.deadDeviceRefs as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 50) : [];
      if (dead.length) await this.prisma.mobileDevice.updateMany({ where: { orgId, id: { in: dead } }, data: { status: "REVOKED" } });
      if (row.purpose === "SAFETY_ALERT") await this.onCall.scanFailedDeliveries(orgId); // not delivered at this level: the existing issue and on-call path, now
    }
    // CommunicationRead is an optional signal and is never used for safety
    return { applied: true };
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v.slice(0, 200) : null);
