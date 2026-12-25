import { kiorlyOutboxUrl } from "../common/kiorly-peer";
import { Injectable } from "@nestjs/common";
import { PARTNER_WEBHOOK_PATH, signControlPlaneRequest, signKiorlyRequest, signWebhook, verifyControlPlaneRequest, verifyKiorlyRequest, verifyWebhook } from "@kiorly/contracts";
import { Inject } from "@nestjs/common";
import { appConfig } from "../config/app-config";
import { open } from "../common/secret-box";
import { PrismaService } from "../prisma/prisma.service";
import { CircuitOpenError, breakerNameFor, guardedFetch } from "../common/outbound-breaker";

export interface WebhookDelivery {
  /** Tenant of the event: selects the per-partner Kiorly URL, secret and client key (IntegrationClient KIORLY_BOOKING). */
  orgId?: string;
  body: string;
  eventId: string;
  eventType: string;
  /** Outbox target: KIORLY (default) or `CLINIC:<integrationClientId>` (G-P0-01, the ordering clinic's signed callback). */
  target?: string;
}
export interface WebhookResult {
  ok: boolean;
  status: number;
  error?: string;
  /** The marketplace circuit breaker is open: nothing was sent and the attempt must not be counted against the row's budget. */
  deferred?: boolean;
}

/**
 * Kiorly webhook transport (KIORLY_MODE=mock|real). Both sign with the contract HMAC scheme (X-Kiorly-* headers).
 * Target resolution (kiorly-contracts 1.4.0): the tenant's KIORLY_BOOKING IntegrationClient gives `${kiorlyBaseUrl}/api/v1/webhooks/lab`, the
 * per-partner webhook secret and the X-Kiorly-Client-Key header; env values are the single-tenant fallback.
 */
@Injectable()
export class WebhookTransport {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Mock sink: what a Kiorly receiver would have accepted (de-duplicated on eventId). Test/dev inspection only. */
  readonly received = new Map<string, { type: string; body: string }>();
  failNext = 0;

  /** Where the product-key (control plane) calls of this tenant go: the tenant's Kiorly base (its KIORLY_BOOKING client), else the origin of KIORLY_FLAGS_URL. */
  private async kiorlyOrigin(orgId?: string): Promise<string | null> {
    const client = orgId ? await this.prisma.integrationClient.findFirst({ where: { orgId, source: "KIORLY_BOOKING", active: true }, orderBy: { createdAt: "asc" } }) : null;
    if (client?.kiorlyBaseUrl) return client.kiorlyBaseUrl.replace(/\/+$/, "");
    try { return process.env.KIORLY_FLAGS_URL ? new URL(process.env.KIORLY_FLAGS_URL!).origin : null; } catch { return null; }
  }

  /**
   * LabFacilityRecordUpdated is not a webhook: it is the signed `POST /api/v1/lab/facility-records` call of contracts 1.18.0 (product key `kiorly-lab`, control-plane HMAC).
   * Without a product key the delivery fails and is retried; it is never dropped silently. Only the event data travels (verification facts, no documents).
   */
  private async deliverFacility(d: WebhookDelivery): Promise<WebhookResult> {
    const key = process.env.KIORLY_PRODUCT_KEY, secret = process.env.KIORLY_PRODUCT_SECRET;
    if (!key || !secret) return { ok: false, status: 0, error: "KIORLY_PRODUCT_KEY / KIORLY_PRODUCT_SECRET not configured" };
    const origin = await this.kiorlyOrigin(d.orgId);
    if (!origin) return { ok: false, status: 0, error: "Kiorly base URL not configured" };
    const body = JSON.stringify((JSON.parse(d.body) as { data: unknown }).data);
    const path = "/api/v1/lab/facility-records";
    const signed = signControlPlaneRequest({ productKey: key, productSecret: secret, method: "POST", path, body });
    const headers = { ...signed.headers, "content-type": "application/json", "X-Kiorly-Event-Id": d.eventId };
    if (appConfig.kiorlyMode() === "real") {
      try {
        const res = await guardedFetch(breakerNameFor("marketplace.outbox", origin), `${origin}${path}`, { method: "POST", headers, body, signal: AbortSignal.timeout(8000) });
        return { ok: res.ok, status: res.status, error: res.ok ? undefined : `HTTP ${res.status}` };
      } catch (e) {
        if (e instanceof CircuitOpenError) return { ok: false, status: 0, error: e.message, deferred: true };
        return { ok: false, status: 0, error: (e as Error).message };
      }
    }
    if (this.failNext > 0) { this.failNext--; return { ok: false, status: 503, error: "mock receiver unavailable" }; }
    const v = verifyControlPlaneRequest({ headers, method: "POST", path, body, secret } as never);
    if (!v.ok) return { ok: false, status: 401, error: v.reason };
    if (!this.received.has(d.eventId)) this.received.set(d.eventId, { type: d.eventType, body });
    return { ok: true, status: 200 };
  }

  /** Mock sink of the clinic callbacks (key: `<clientId>:<eventId>`). Test/dev inspection only. */
  readonly receivedByClinic = new Map<string, { type: string; body: string }>();

  /**
   * G-P0-01: a lab event to the ordering Kiorly Clinic. The body is the same envelope (opaque ids only); it is signed with the Kiorly request scheme
   * (X-Kiorly-Client-Key, timestamp, nonce, HMAC over method, path and body hash) using the client key and secret that clinic issued to this lab, which is
   * what the Clinic's marketplace guard verifies. No callback or no secret: the delivery fails and is retried, then dead-lettered; it is never dropped.
   */
  private async deliverClinic(d: WebhookDelivery, clientId: string): Promise<WebhookResult> {
    const c = d.orgId ? await this.prisma.integrationClient.findFirst({ where: { id: clientId, orgId: d.orgId, active: true } }) : null;
    if (!c?.callbackUrl || !c.callbackKey || !c.callbackSecretEnc) return { ok: false, status: 0, error: "clinic callback not configured" };
    const url = new URL(c.callbackUrl);
    const secret = open(c.callbackSecretEnc);
    const signed = signKiorlyRequest({ clientKey: c.callbackKey, clientSecret: secret, method: "POST", path: url.pathname, body: d.body });
    const headers: Record<string, string> = { ...signed.headers, "content-type": "application/json", "X-Kiorly-Event-Id": d.eventId };
    if (appConfig.kiorlyMode() === "real") {
      try {
        const res = await fetch(url, { method: "POST", headers, body: d.body, signal: AbortSignal.timeout(8000), redirect: "error" });
        return { ok: res.ok, status: res.status, error: res.ok ? undefined : `HTTP ${res.status}` };
      } catch (e) {
        return { ok: false, status: 0, error: (e as Error).message };
      }
    }
    if (this.failNext > 0) { this.failNext--; return { ok: false, status: 503, error: "mock receiver unavailable" }; }
    const v = verifyKiorlyRequest({ headers, method: "POST", path: url.pathname, body: d.body, secret });
    if (!v.ok) return { ok: false, status: 401, error: v.reason };
    const key = `${clientId}:${d.eventId}`;
    if (!this.receivedByClinic.has(key)) this.receivedByClinic.set(key, { type: d.eventType, body: d.body });
    return { ok: true, status: 200 };
  }

  async deliver(d: WebhookDelivery): Promise<WebhookResult> {
    if (d.target?.startsWith("CLINIC:")) return this.deliverClinic(d, d.target.slice("CLINIC:".length));
    if (d.eventType === "LabFacilityRecordUpdated") return this.deliverFacility(d);
    const client = d.orgId ? await this.prisma.integrationClient.findFirst({ where: { orgId: d.orgId, source: "KIORLY_BOOKING", active: true }, orderBy: { createdAt: "asc" } }) : null;
    const secret = client?.webhookSecretEnc ? open(client.webhookSecretEnc) : appConfig.kiorlyWebhookSecret();
    const url = kiorlyOutboxUrl(PARTNER_WEBHOOK_PATH.lab, client?.kiorlyBaseUrl);
    // W484: nothing is signed or sent without a configured host (retryable, typed); mock mode needs no URL
    if (!url && appConfig.kiorlyMode() === "real") return { ok: false, status: 0, error: "KIORLY_NOT_CONFIGURED: no Kiorly outbox host is configured for this deployment" };
    const signed = signWebhook({ secret, body: d.body, eventType: d.eventType, eventId: d.eventId, clientKey: client?.key });
    if (appConfig.kiorlyMode() === "real") {
      try {
        const res = await guardedFetch(breakerNameFor("marketplace.outbox", url!), url!, { method: "POST", headers: signed.headers, body: d.body, signal: AbortSignal.timeout(8000) });
        return { ok: res.ok, status: res.status, error: res.ok ? undefined : `HTTP ${res.status}` };
      } catch (e) {
        if (e instanceof CircuitOpenError) return { ok: false, status: 0, error: e.message, deferred: true };
        return { ok: false, status: 0, error: (e as Error).message };
      }
    }
    // mock: exercise the same signing + verification path a real Kiorly receiver uses.
    if (this.failNext > 0) {
      this.failNext--;
      return { ok: false, status: 503, error: "mock receiver unavailable" };
    }
    const v = verifyWebhook({ secret, body: d.body, timestamp: signed.headers["X-Kiorly-Timestamp"], signature: signed.headers["X-Kiorly-Signature"] });
    if (!v.ok) return { ok: false, status: 401, error: v.reason };
    if (!this.received.has(d.eventId)) this.received.set(d.eventId, { type: d.eventType, body: d.body });
    return { ok: true, status: 200 };
  }
}
