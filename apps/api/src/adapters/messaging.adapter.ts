import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit, Optional } from "@nestjs/common";
import { RAW_VALUE } from "./raw-value";
import type { NotificationChannel, NotificationPurpose } from "../generated/prisma/client";
import { appConfig } from "../config/app-config";
import { PrismaService } from "../prisma/prisma.service";
import type { Db } from "../common/db";
import { MobilePushService } from "./mobile-push.adapter";
import { renderMessage, servedTemplateLocale, toLocale } from "./message-templates";
import { ProviderError, type FetchLike } from "../providers/http";
import { messageProvider } from "../providers/messaging-provider";
import { providerConfig, providerMode } from "../providers/provider-env";
import type { MessageChannelKind } from "../providers/provider-types";
import { CommsHubService } from "../comms-hub/comms-hub.service";

export interface SendInput {
  orgId: string;
  channel: NotificationChannel;
  purpose: NotificationPurpose;
  /** Opaque recipient (phone/email/staff id). Never logged. */
  recipientRef: string;
  /** Template id. Placeholders are marked TODO_NEEDS_HUMAN until approved (NH-LB-018). */
  templateId: string;
  /** Parameters for the template. MUST NOT contain raw result values or clinical data. */
  params?: Record<string, string | number>;
  relatedType?: string;
  relatedId?: string;
  attemptNo?: number;
  /** Hub recipient kind (contract enum). Default: STAFF for push, EXTERNAL_CLINICIAN for critical messages to the ordering doctor, else PATIENT. */
  recipientKind?: "PATIENT" | "STAFF" | "EXTERNAL_CLINICIAN" | "SUPPLIER";
  /** Hub template variables beyond `org` (only those the catalogue template declares are sent), e.g. a supplier order's reference, link and date. */
  hubVariables?: Record<string, string>;
}

/** Substrings that must never travel in a notification (KLCRIT03). */
const FORBIDDEN_PARAM_KEYS = /value|result|analyte|diagnosis|mmol|mg\/dl|g\/dl/i;

/**
 * Messaging port. Each of SMS / EMAIL / WHATSAPP has its own provider (src/providers) and its own switch: SMS_MODE / EMAIL_MODE / WHATSAPP_MODE
 * (legacy MESSAGING_MODE is the default for all three). PUSH stays on the mobile push service; VOICE has no provider yet (mock inbox only).
 * mock and real run the SAME path: validation (no raw values) -> template render -> NotificationAttempt row (QUEUED) -> provider.send
 * (idempotency key = row id) -> SENT / FAILED with the mapped error. Delivery receipts update the row via the signed webhook
 * (POST /webhooks/providers/:kind). Inside a caller's transaction a real send is deferred until after commit (never hold a tx open on the network).
 */
@Injectable()
export class MessagingAdapter implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(MessagingAdapter.name);
  private sweeper?: NodeJS.Timeout;
  /** Test seam: inject a fetch for the real HTTP providers. */
  static fetchImpl?: FetchLike;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(MobilePushService) private readonly mobilePush?: MobilePushService,
    @Optional() @Inject(CommsHubService) private readonly hub?: CommsHubService,
  ) {}

  onModuleInit() {
    if (appConfig.timersEnabled() && (["SMS", "EMAIL", "WHATSAPP"] as const).some((k) => providerMode(k) === "real")) {
      this.sweeper = setInterval(() => void this.dispatchQueued().catch(() => undefined), 30_000);
      this.sweeper.unref();
    }
  }
  onModuleDestroy() { if (this.sweeper) clearInterval(this.sweeper); }

  async send(input: SendInput, db: Db = this.prisma): Promise<{ id: string; status: "SENT" | "FAILED" }> {
    for (const [k, v] of Object.entries(input.params ?? {})) {
      if (FORBIDDEN_PARAM_KEYS.test(k) || (typeof v === "string" && RAW_VALUE.test(v))) {
        throw new Error(`notification param "${k}" looks like a raw result value; notifications never carry raw values`);
      }
    }
    const kind = input.channel === "SMS" || input.channel === "EMAIL" || input.channel === "WHATSAPP" ? input.channel : null;
    // PUSH / VOICE: in-app inbox only (mock row). A deterministic failure keeps retry paths testable: recipients ending in "-fail".
    if (!kind) {
      const fail = input.recipientRef.endsWith("-fail");
      const row = await db.notificationAttempt.create({ data: { ...this.rowData(input), status: fail ? "FAILED" : "SENT", error: fail ? "mock provider rejected recipient" : null, providerMessageId: fail ? null : `mock_${Date.now().toString(36)}` } });
      if (input.channel === "PUSH" && !fail) await this.mobilePush?.mirror({ orgId: input.orgId, recipientRef: input.recipientRef, purpose: input.purpose, params: input.params, relatedType: input.relatedType, relatedId: input.relatedId }, db);
      return { id: row.id, status: fail ? "FAILED" : "SENT" };
    }
    // ADR-101 part D: with lab.comms_via_hub on for the organisation, primary = the hub sends (one request per attempt, idempotencyKey = attempt id) and the
    // legacy provider is skipped; shadow = the legacy path below runs unchanged and the hub only gets a dryRun copy. OFF (the default) = exactly the old path.
    const hubMode = this.hub ? await this.hub.mode(input.orgId, db) : "off";
    // a purpose without a catalogue template (CONVERSATION -> ops-registered CONVERSATIONAL_REPLY) stays on the existing sender in every mode
    const hubTemplate = hubMode !== "off" && CommsHubService.hasTemplate(input.purpose);
    if (hubMode === "primary" && hubTemplate) return this.sendViaHub(input, db);
    const row = await db.notificationAttempt.create({ data: { ...this.rowData(input), status: "QUEUED" } });
    if (hubMode === "shadow" && hubTemplate) await this.shadowCopy(input, row.id, db);
    const real = providerMode(kind) === "real";
    if (real && db !== (this.prisma as unknown)) {
      const t = setTimeout(() => void this.dispatchQueued().catch(() => undefined), 400);
      t.unref();
      return { id: row.id, status: "SENT" };
    }
    const status = await this.dispatch(row.id, db);
    return { id: row.id, status };
  }

  /** Critical purposes follow the ADR-101 safety rule: the local alert (CriticalAlert row, dashboard) exists first; the hub request is only queued, never awaited. */
  private static readonly SAFETY_PURPOSES = new Set(["CRITICAL_ALERT", "CRITICAL_ESCALATION", "SAFETY_ALERT"]);

  private async sendViaHub(input: SendInput, db: Db): Promise<{ id: string; status: "SENT" | "FAILED" }> {
    const row = await db.notificationAttempt.create({ data: { ...this.rowData(input), status: "SENT", providerMessageId: "hub:queued" } });
    const kind = input.recipientKind ?? (input.channel === "PUSH" ? "STAFF" : input.relatedType === "CriticalAlert" ? "EXTERNAL_CLINICIAN" : "PATIENT");
    let req: NonNullable<ReturnType<typeof CommsHubService.toRequest>>;
    try {
      req = CommsHubService.toRequest({ orgId: input.orgId, orgName: await this.hub!.orgName(input.orgId, db), idempotencyKey: row.id, purpose: input.purpose, channel: input.channel, recipientRef: input.recipientRef, recipientKind: kind, locale: input.params?.locale, deepLink: { kind: CommsHubService.deepLinkKind(input.relatedType), ref: input.relatedId }, attemptRef: row.id, variables: input.hubVariables })!;
    } catch (e) {
      // a request the hub would refuse is never queued; for a critical value this is a FAILED attempt, i.e. the existing delivery-issue path
      await db.notificationAttempt.update({ where: { id: row.id }, data: { status: "FAILED", error: `HUB_${(e as Error).message}`.slice(0, 200) } });
      return { id: row.id, status: "FAILED" };
    }
    if (MessagingAdapter.SAFETY_PURPOSES.has(input.purpose)) {
      const r = await this.hub!.sendSafety(req, async () => {
        if (input.relatedType === "CriticalAlert" && input.relatedId && !(await db.criticalAlert.findUnique({ where: { id: input.relatedId }, select: { id: true } }))) throw new Error("critical alert row missing");
      }, db);
      if (!r.queued) {
        await db.notificationAttempt.update({ where: { id: row.id }, data: { status: "FAILED", error: `HUB_QUEUE_FAILED: ${r.queueError ?? ""}`.slice(0, 200) } });
        return { id: row.id, status: "FAILED" };
      }
      return { id: row.id, status: "SENT" };
    }
    try { await this.hub!.enqueue(req, db); }
    catch (e) {
      await db.notificationAttempt.update({ where: { id: row.id }, data: { status: "FAILED", error: `HUB_${(e as Error).message}`.slice(0, 200) } });
      return { id: row.id, status: "FAILED" };
    }
    return { id: row.id, status: "SENT" };
  }

  /** Shadow mode: a dryRun copy with its own key; it can never change what the legacy path does or sends (errors are swallowed and logged). */
  private async shadowCopy(input: SendInput, attemptId: string, db: Db) {
    try {
      const kind = input.recipientKind ?? (input.relatedType === "CriticalAlert" ? "EXTERNAL_CLINICIAN" : "PATIENT");
      const req = CommsHubService.toRequest({ orgId: input.orgId, orgName: await this.hub!.orgName(input.orgId, db), idempotencyKey: `shadow.${attemptId}`, purpose: input.purpose, channel: input.channel, recipientRef: input.recipientRef, recipientKind: kind, locale: input.params?.locale, deepLink: { kind: CommsHubService.deepLinkKind(input.relatedType), ref: input.relatedId }, dryRun: true, variables: input.hubVariables });
      if (req) await this.hub!.enqueue(req, db);
    } catch (e) { this.log.warn(`shadow comms copy skipped: ${(e as Error).message}`); }
  }

  private rowData(input: SendInput) {
    return { orgId: input.orgId, channel: input.channel, purpose: input.purpose, recipientRef: input.recipientRef, templateId: input.templateId, params: input.params ?? {}, attemptNo: input.attemptNo ?? 1, relatedType: input.relatedType, relatedId: input.relatedId };
  }

  /** Sends one QUEUED row through its channel provider and records the outcome. Never throws. */
  async dispatch(id: string, db: Db = this.prisma): Promise<"SENT" | "FAILED"> {
    const row = await db.notificationAttempt.findUnique({ where: { id } });
    if (!row || row.status !== "QUEUED") return row?.status === "FAILED" ? "FAILED" : "SENT";
    const kind = row.channel as MessageChannelKind;
    const params = (row.params ?? {}) as Record<string, string | number>;
    const locale = servedTemplateLocale(row.templateId, toLocale(params.locale)); // fr/es only where a template exists, else the English source
    const body = renderMessage(row.templateId, params, locale);
    try {
      const provider = messageProvider(kind, process.env, MessagingAdapter.fetchImpl);
      const cfg = providerConfig(kind);
      const r = await provider.send({ channel: kind, to: row.recipientRef, from: cfg.senderId, templateId: row.templateId, locale, subject: body.subject, text: body.text, params, reference: row.id, idempotencyKey: row.id });
      await db.notificationAttempt.updateMany({ where: { id, status: "QUEUED" }, data: { status: "SENT", providerMessageId: r.providerMessageId, error: null } });
      return "SENT";
    } catch (e) {
      const code = e instanceof ProviderError ? e.code : "UNEXPECTED";
      const msg = e instanceof ProviderError ? e.message : "unexpected provider failure";
      this.log.warn(`${kind} send failed (${code}) for notification ${id}`);
      await db.notificationAttempt.updateMany({ where: { id, status: "QUEUED" }, data: { status: "FAILED", error: `${code}: ${msg}`.slice(0, 200) } });
      return "FAILED";
    }
  }

  /** Background sweep: dispatches QUEUED provider rows (deferred in-tx sends, or rows left by a crashed process). */
  async dispatchQueued(limit = 50): Promise<number> {
    const rows = await this.prisma.notificationAttempt.findMany({ where: { status: "QUEUED", channel: { in: ["SMS", "EMAIL", "WHATSAPP"] }, createdAt: { lt: new Date(Date.now() - 300) } }, orderBy: { createdAt: "asc" }, take: limit, select: { id: true } });
    for (const r of rows) await this.dispatch(r.id);
    return rows.length;
  }
}
