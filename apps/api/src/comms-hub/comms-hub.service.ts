import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { commsClient } from "@kiorly/engines";
import { checkTemplateVariables, templateKeyFor, templateOfKey, validateCommunicationRequest } from "@kiorly/contracts";
import type { NotificationChannel, NotificationPurpose, Prisma } from "../generated/prisma/client";
import { appConfig } from "../config/app-config";
import type { Db } from "../common/db";
import { AuditService } from "../audit/audit.service";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";
import { kiorlyEnv } from "../common/env-compat";

type Row = commsClient.CommsOutboxRow;
type Req = commsClient.CommsRequest;
export type HubMode = "off" | "shadow" | "primary";
export type DeepLinkKind = "NONE" | "APPOINTMENT" | "RESULT" | "REPORT" | "ORDER" | "PRESCRIPTION" | "INVOICE" | "ALERT" | "CONVERSATION" | "ACCOUNT";
export const LAB_PRODUCT = "kiorly-lab";
export const HUB_FLAG = "lab.comms_via_hub";
export const HUB_MODE_KEY = "comms_hub.mode";
/** Lab notification purpose -> hub purpose (ADR-101 part D). Critical values are SAFETY_ALERT; nothing here carries a value or a test name. */
export const HUB_PURPOSE: Record<NotificationPurpose, string> = {
  RESULT_READY: "RESULT_READY", REPORT_CORRECTED: "RESULT_READY", REPORT_OTP: "ACCOUNT_SECURITY", REPORT_EXPORT: "REPORT_DELIVERY",
  CRITICAL_ALERT: "SAFETY_ALERT", CRITICAL_ESCALATION: "SAFETY_ALERT", SAFETY_ALERT: "SAFETY_ALERT",
  COLLECTION_REMINDER: "ORDER_UPDATE", RECOLLECTION: "ORDER_UPDATE", SLA_ALERT: "STAFF_ALERT", CONVERSATION: "CONVERSATIONAL_REPLY",
  SUPPLIER_ORDER: "SUPPLIER_ORDER",
} as Record<NotificationPurpose, string>;
const CONSENT_BASIS: Record<string, string> = { SAFETY_ALERT: "SAFETY", ACCOUNT_SECURITY: "SECURITY", STAFF_ALERT: "TRANSACTIONAL" };
const HUB_CHANNEL: Partial<Record<NotificationChannel, commsClient.CommsChannel>> = { WHATSAPP: "WHATSAPP", SMS: "SMS", EMAIL: "EMAIL", PUSH: "PUSH" };
/** ADR-101: a critical notification handed to the hub that is not DELIVERED within this time counts as not delivered (the existing CriticalDeliveryIssue path). */
export const SAFETY_DELIVERY_TIMEOUT_MS = (commsClient.PURPOSE_RUNTIME.SAFETY_ALERT?.ttlSeconds ?? 900) * 1000;

/** Prisma implementation of the engine's CommsOutboxStore port. `enqueueIn` writes inside the caller's transaction (transactional outbox). */
export class PrismaCommsOutboxStore implements commsClient.CommsOutboxStore {
  constructor(private readonly prisma: PrismaService) {}
  /** The next enqueue goes into this transaction client (set by CommsHubService.enqueue, cleared right after). */
  tx: Db | null = null;
  async enqueue(row: Row) {
    const db = this.tx ?? this.prisma;
    const existing = await db.commsOutbox.findUnique({ where: { orgId_idempotencyKey: { orgId: row.orgId, idempotencyKey: row.idempotencyKey } }, select: { id: true } });
    if (existing) return { id: existing.id, duplicate: true };
    const r = row.request as Req & { attemptRef?: string };
    await db.commsOutbox.create({
      data: {
        id: row.id, orgId: row.orgId, idempotencyKey: row.idempotencyKey, purpose: row.purpose, request: stripLocal(r) as unknown as Prisma.InputJsonValue, state: row.state, attempts: row.attempts,
        nextAttemptAt: new Date(row.nextAttemptAt), expiresAt: new Date(row.expiresAt), leaseUntil: new Date(row.leaseUntil), attemptRef: r.attemptRef ?? null, dryRun: r.dryRun === true,
      },
    });
    return { id: row.id, duplicate: false };
  }
  async claimDue(now: number, limit: number, leaseMs: number): Promise<Row[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "CommsOutbox" SET "leaseUntil" = ${new Date(now + leaseMs)}, "updatedAt" = now()
      WHERE id IN (SELECT id FROM "CommsOutbox" WHERE state = 'PENDING' AND "nextAttemptAt" <= ${new Date(now)} AND "leaseUntil" <= ${new Date(now)}
                   ORDER BY "nextAttemptAt", "createdAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING id`;
    if (!rows.length) return [];
    const full = await this.prisma.commsOutbox.findMany({ where: { id: { in: rows.map((r) => r.id) } }, orderBy: { nextAttemptAt: "asc" } });
    return full.map((r) => ({
      id: r.id, orgId: r.orgId, idempotencyKey: r.idempotencyKey, purpose: r.purpose, request: r.request as unknown as Req, state: r.state as Row["state"], attempts: r.attempts,
      nextAttemptAt: r.nextAttemptAt.getTime(), expiresAt: r.expiresAt.getTime(), leaseUntil: r.leaseUntil.getTime(), createdAt: r.createdAt.getTime(),
      ...(r.communicationId ? { communicationId: r.communicationId } : {}), ...(r.acceptStatus ? { acceptStatus: r.acceptStatus } : {}), ...(r.lastError ? { lastError: r.lastError } : {}),
    }));
  }
  async update(id: string, patch: Partial<Row>) {
    await this.prisma.commsOutbox.update({
      where: { id },
      data: {
        ...(patch.state ? { state: patch.state } : {}), ...(patch.attempts !== undefined ? { attempts: patch.attempts } : {}),
        ...(patch.nextAttemptAt !== undefined ? { nextAttemptAt: new Date(patch.nextAttemptAt) } : {}), ...(patch.leaseUntil !== undefined ? { leaseUntil: new Date(patch.leaseUntil) } : {}),
        ...(patch.communicationId !== undefined ? { communicationId: patch.communicationId } : {}), ...(patch.acceptStatus !== undefined ? { acceptStatus: patch.acceptStatus } : {}),
        ...(patch.lastError !== undefined ? { lastError: patch.lastError?.slice(0, 200) ?? null } : {}),
      },
    });
  }
}
/** The local bookkeeping field never travels to the hub (the contract body is closed). */
function stripLocal(r: Req & { attemptRef?: string }): Req { const { attemptRef: _a, ...rest } = r; return rest; }

/**
 * ADR-101 part D: the Lab side of the single communication layer. OFF unless `lab.comms_via_hub` (launch-locked, depends on `kiorex.comms_ingress`) is on for the
 * organisation. Then `comms_hub.mode` (org config) picks `shadow` (default: the legacy sender still sends, the hub gets a dryRun copy) or `primary` (the hub sends,
 * the legacy provider call is skipped). Requests are written to the CommsOutbox in the caller's transaction; the dispatcher sends them later, so no request path
 * ever waits on the hub. Configuration: KIORLY_COMMS_URL, KIORLY_COMMS_PRODUCT_KEY (else KIORLY_PRODUCT_KEY), KIORLY_COMMS_REQUEST_SECRET; callbacks are verified
 * with KIORLY_COMMS_CALLBACK_SECRETS (comma list, current first). No defaults: unconfigured = rows stay PENDING and expire; nothing is sent.
 */
@Injectable()
export class CommsHubService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CommsHubService.name);
  readonly store: PrismaCommsOutboxStore;
  private dispatcher: commsClient.CommsDispatcher | null = null;
  private client: commsClient.CommsClient | null = null;
  private timer?: NodeJS.Timeout;
  private purgeTimer?: NodeJS.Timeout;
  /** Set by OnCallService: a critical (SAFETY_ALERT) request that ended FAILED or EXPIRED turns into a delivery issue at once (the existing fallback path). */
  onSafetyFailure?: (orgId: string) => Promise<unknown>;
  /** Test seam: the HTTP function the client uses (default: fetch with a timeout). */
  static http?: commsClient.CommsHttp;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    this.store = new PrismaCommsOutboxStore(prisma);
  }

  onModuleInit() {
    if (appConfig.timersEnabled()) {
      this.timer = setInterval(() => void this.tick().catch((e) => this.log.warn(`comms tick failed: ${(e as Error).message}`)), 5_000);
      this.timer.unref();
      this.purgeTimer = setInterval(() => void this.purgeFinalRecipients().catch((e) => this.log.warn(`comms retention purge failed: ${(e as Error).message}`)), 6 * 3_600_000);
      this.purgeTimer.unref();
    }
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); if (this.purgeTimer) clearInterval(this.purgeTimer); }

  /**
   * ADR-101 retention: 7 days after a row reached a final state (SENT, FAILED, EXPIRED; `updatedAt` is the time of that last change), the contact points and
   * variables are cleared from the stored request (`recipient` and `variables` set to null). The rest of the row (purpose, template key, ids, outcome) stays for
   * audit. Idempotent; one audit row per organisation and run. Returns the number of rows cleared.
   */
  async purgeFinalRecipients(now = new Date(), olderThanDays = 7): Promise<number> {
    const cutoff = new Date(now.getTime() - olderThanDays * 86_400_000);
    const rows = await this.prisma.$queryRaw<{ orgId: string }[]>`
      UPDATE "CommsOutbox" SET request = jsonb_set(jsonb_set(request, '{recipient}', 'null'::jsonb), '{variables}', 'null'::jsonb)
      WHERE state IN ('SENT', 'FAILED', 'EXPIRED') AND "updatedAt" < ${cutoff}
        AND (COALESCE(request->'recipient', 'null'::jsonb) <> 'null'::jsonb OR COALESCE(request->'variables', 'null'::jsonb) <> 'null'::jsonb)
      RETURNING "orgId"`;
    const perOrg = new Map<string, number>();
    for (const r of rows) perOrg.set(r.orgId, (perOrg.get(r.orgId) ?? 0) + 1);
    for (const [orgId, count] of perOrg) await this.audit.record({ orgId, actorId: null, action: "comms.retention_purge", entityType: "CommsOutbox", entityId: orgId, meta: { rows: count, olderThanDays } });
    return rows.length;
  }

  static configured(env = process.env): boolean { return Boolean(kiorlyEnv(env, "COMMS_URL") && (kiorlyEnv(env, "COMMS_PRODUCT_KEY") || kiorlyEnv(env, "PRODUCT_KEY")) && kiorlyEnv(env, "COMMS_REQUEST_SECRET")); }
  static callbackSecrets(env = process.env): string[] { return (kiorlyEnv(env, "COMMS_CALLBACK_SECRETS") ?? "").split(",").map((s) => s.trim()).filter(Boolean); }

  /** Rebuilds the client from the environment (tests change it). */
  private ensureDispatcher(): commsClient.CommsDispatcher {
    const key = `${kiorlyEnv(process.env, "COMMS_URL")}|${kiorlyEnv(process.env, "COMMS_PRODUCT_KEY") ?? kiorlyEnv(process.env, "PRODUCT_KEY")}|${kiorlyEnv(process.env, "COMMS_REQUEST_SECRET")}`;
    if (!this.dispatcher || (this.dispatcher as unknown as { __key?: string }).__key !== key) {
      const http: commsClient.CommsHttp = CommsHubService.http ?? (async (r) => {
        const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body, signal: AbortSignal.timeout(r.timeoutMs), redirect: "error" });
        return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() };
      });
      this.client = new commsClient.CommsClient({ baseUrl: kiorlyEnv(process.env, "COMMS_URL") ?? "http://unconfigured.invalid", productKey: kiorlyEnv(process.env, "COMMS_PRODUCT_KEY") ?? kiorlyEnv(process.env, "PRODUCT_KEY") ?? "unconfigured", secret: kiorlyEnv(process.env, "COMMS_REQUEST_SECRET") ?? "unconfigured", http, timeoutMs: 5000 });
      this.dispatcher = new commsClient.CommsDispatcher(this.store, this.client, { onFinal: (row, out) => this.onFinal(row, out) });
      (this.dispatcher as unknown as { __key?: string }).__key = key;
    }
    return this.dispatcher;
  }

  /** off unless the launch-locked flag is on for this organisation; then shadow unless the organisation chose primary. */
  async mode(orgId: string, db: Db = this.prisma): Promise<HubMode> {
    const tenant = await db.tenant.findUnique({ where: { id: orgId }, select: { marketCode: true, integrationMode: true } });
    if (!tenant || tenant.integrationMode === "STANDALONE") return "off"; // a standalone lab talks to no external service
    if (!this.flags.evaluate(HUB_FLAG, { orgId, market: tenant.marketCode }).enabled) return "off";
    const e = await db.configEntry.findFirst({ where: { orgId, key: HUB_MODE_KEY, level: "org", scope: orgId }, select: { value: true } });
    return e?.value === "primary" ? "primary" : "shadow";
  }

  /** Builds the contract request for one notification. Variables pass through the adapter's no-values check first; at most 20, 200 characters each. */
  /**
   * Builds the contract request for one notification (contracts 1.33.0 template catalogue). The key is the ONE catalogue template for the purpose
   * (`templateKeyFor("kiorly-lab", purpose)`, e.g. lab.result_ready); the only variable is the organisation's public name (`org`, where the template declares it); internal ids (report,
   * alert, order, inbox row) travel in `deepLink.ref`, never as variables. Checked with `checkTemplateVariables` (the hub's own rules) before it is queued.
   * Returns null when the purpose has no catalogue template (CONVERSATIONAL_REPLY is ops-registered): that notification stays on the existing sender.
   */
  static toRequest(i: { orgId: string; orgName: string; idempotencyKey: string; purpose: NotificationPurpose; channel: NotificationChannel; recipientRef: string; recipientKind: "PATIENT" | "STAFF" | "EXTERNAL_CLINICIAN" | "SUPPLIER"; locale?: unknown; deepLink?: { kind: DeepLinkKind; ref?: string }; push?: { deviceRef: string; token: string; platform: string }[]; attemptRef?: string; dryRun?: boolean; market?: string; variables?: Record<string, string> }): (Req & { attemptRef?: string }) | null {
    const purpose = HUB_PURPOSE[i.purpose] ?? "STAFF_ALERT";
    const templateKey = templateKeyFor(LAB_PRODUCT, purpose);
    if (!templateKey) return null;
    // only what the template declares: `org` where the catalogue has it (ACCOUNT_SECURITY declares only an optional `at`, which the Lab does not send)
    const declared = (templateOfKey(templateKey)?.variables ?? {}) as Record<string, string>;
    const variables: Record<string, string> = "org" in declared ? { org: i.orgName.slice(0, 120) } : {};
    // extra business variables (a supplier order's reference, link token and date) only where the template declares them; never clinical content
    for (const [k, v] of Object.entries(i.variables ?? {})) if (k in declared && k !== "org" && v) variables[k] = v;
    const problem = checkTemplateVariables(templateKey, purpose, variables);
    if (problem) throw new Error(`COMMS_${problem.code}:${problem.paths.join(",")}`);
    const ch = HUB_CHANNEL[i.channel];
    // `ref` is opaque (the hub stores it and echoes it in every status event): a staff id only for push, where recipientRef IS the staff id; otherwise
    // (patients, doctors, on-call contacts reached by SMS, WhatsApp or e-mail) recipientRef is a phone or address, which travels only as the contact point.
    const recipient: Req["recipient"] = { ref: i.channel === "PUSH" && i.recipientKind === "STAFF" ? i.recipientRef : `nr_${i.attemptRef ?? i.idempotencyKey}`, kind: i.recipientKind };
    if (i.channel === "EMAIL") recipient.email = i.recipientRef;
    else if (i.channel === "SMS" || i.channel === "WHATSAPP") recipient.phone = i.recipientRef;
    if (i.push?.length) recipient.push = i.push.map((p) => ({ ...p, app: "kiorly" }));
    const req: Req & { attemptRef?: string } = {
      idempotencyKey: i.idempotencyKey, orgId: i.orgId, ...(i.market ? { market: i.market } : {}), purpose, templateKey,
      locale: i.locale === "ar" ? "ar" : "en", recipient, ...(Object.keys(variables).length ? { variables } : {}),
      consent: { basis: CONSENT_BASIS[purpose] ?? "TRANSACTIONAL" }, ...(ch ? { channels: [ch] } : {}), correlationId: i.attemptRef ?? i.idempotencyKey,
      ...(i.deepLink ? { deepLink: i.deepLink.ref ? { kind: i.deepLink.kind, ref: i.deepLink.ref.slice(0, 128) } : { kind: i.deepLink.kind } } : {}),
      ...(i.dryRun ? { dryRun: true } : {}), ...(i.attemptRef ? { attemptRef: i.attemptRef } : {}),
    };
    // the full contract check the hub runs: a request it would refuse (e.g. an unknown recipient kind) is never queued
    let { attemptRef: _a, ...wire } = req;
    let v = validateCommunicationRequest(wire);
    // a channel restriction outside the purpose's chain is dropped (the hub routes within the chain); anything else invalid is never queued
    if (!v.valid && req.channels && (v.errors ?? []).every((e: string) => e.startsWith("/channels"))) { delete req.channels; ({ attemptRef: _a, ...wire } = req); v = validateCommunicationRequest(wire); }
    if (!v.valid) throw new Error(`COMMS_${v.code ?? "VALIDATION_FAILED"}:${(v.errors ?? []).join(",").slice(0, 150)}`);
    return req;
  }

  /** True when the purpose has a catalogue template for the Lab (otherwise it stays on the existing sender). */
  static hasTemplate(purpose: NotificationPurpose): boolean { return Boolean(templateKeyFor(LAB_PRODUCT, HUB_PURPOSE[purpose] ?? "STAFF_ALERT")); }

  /** deepLink.kind for a notification's related record (contract enum). */
  static deepLinkKind(relatedType?: string | null): DeepLinkKind {
    return relatedType === "ReportVersion" ? "REPORT" : relatedType === "CriticalAlert" ? "ALERT" : relatedType === "LabOrder" ? "ORDER" : relatedType === "Invoice" ? "INVOICE" : relatedType === "Conversation" ? "CONVERSATION" : "NONE";
  }

  /** Public name of the organisation (the catalogue's `org` variable). */
  async orgName(orgId: string, db: Db = this.prisma): Promise<string> {
    return (await db.tenant.findUnique({ where: { id: orgId }, select: { name: true } }))?.name ?? "Kiorly Lab";
  }

  /** Queues one request inside the caller's transaction. Writes a row; never calls the network. */
  async enqueue(req: Req & { attemptRef?: string }, db: Db = this.prisma): Promise<{ id: string; duplicate: boolean }> {
    const d = this.ensureDispatcher();
    this.store.tx = db === (this.prisma as unknown) ? null : db;
    try { return await d.enqueue(req); } finally { this.store.tx = null; }
  }

  /**
   * ADR-101 safety rule for SAFETY_ALERT: the local alert (the CriticalAlert row and dashboard flag, written earlier in the same transaction) is confirmed first,
   * then the request is only queued. A failure to queue never blocks the clinical path: it returns queued=false and the caller records a FAILED attempt, which the
   * existing CriticalDeliveryIssue scan picks up.
   */
  async sendSafety(req: Req & { attemptRef?: string }, localAlert: () => Promise<void>, db: Db = this.prisma) {
    return commsClient.sendWithLocalFallback(req, { localAlert, queue: (r) => this.enqueue(r as Req & { attemptRef?: string }, db) });
  }

  /** One dispatch pass (timer every 5 s; tests call it). Without configuration nothing is attempted and rows wait. */
  async tick() {
    if (!CommsHubService.configured()) return { claimed: 0, sent: 0, rejected: 0, retried: 0, expired: 0, skippedCircuitOpen: 0, unconfigured: true };
    return this.ensureDispatcher().tick();
  }

  /** Final state of a request: audit, and the notification attempt follows (rejected or expired = FAILED, so a critical one becomes a delivery issue). */
  private async onFinal(row: Row, out: commsClient.CommsOutcome | { kind: "expired" }) {
    const ref = (await this.prisma.commsOutbox.findUnique({ where: { id: row.id }, select: { attemptRef: true, dryRun: true } })) ?? { attemptRef: null, dryRun: false };
    await this.audit.record({ orgId: row.orgId, actorId: null, action: `comms.${out.kind}`, entityType: "CommsOutbox", entityId: row.id, meta: { purpose: row.purpose, dryRun: ref.dryRun, ...(out.kind === "accepted" ? { status: out.status } : out.kind === "expired" ? {} : { code: out.code }) } });
    if (ref.dryRun || !ref.attemptRef) return;
    if (out.kind === "accepted") {
      const suppressed = out.status === "SUPPRESSED";
      await this.prisma.notificationAttempt.updateMany({ where: { id: ref.attemptRef, orgId: row.orgId, status: { in: ["QUEUED", "SENT"] } }, data: { providerMessageId: `hub:${out.communicationId}`, ...(suppressed ? { status: "FAILED", error: `HUB_SUPPRESSED:${out.suppressedReason ?? ""}`.slice(0, 200) } : {}) } });
    } else {
      await this.prisma.notificationAttempt.updateMany({ where: { id: ref.attemptRef, orgId: row.orgId, status: { in: ["QUEUED", "SENT"] } }, data: { status: "FAILED", error: (out.kind === "expired" ? "HUB_EXPIRED" : `HUB_${out.code}`).slice(0, 200) } });
    }
    const failed = out.kind !== "accepted" || out.status === "SUPPRESSED";
    if (failed && row.purpose === "SAFETY_ALERT" && this.onSafetyFailure) {
      try { await this.onSafetyFailure(row.orgId); } catch (e) { this.log.warn(`critical delivery-issue scan after a hub failure failed: ${(e as Error).message}`); }
    }
  }

  /** New id for an outbox row (the engine dispatcher uses randomUUID too). */
  static newId() { return randomUUID(); }
}
