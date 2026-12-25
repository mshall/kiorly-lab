// W484 D1 wiring (Lab): in production with no Kiorly host configured, the remaining call sites resolve no loopback host and send nothing.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { seal } from "./secret-box";
import { appConfig } from "../config/app-config";
import { PassportScanService } from "../modules/orders/passport-scan.service";
import { WebhookTransport } from "../outbox/webhook-transport";
import { CommissionStatementService } from "../modules/growth/commission-statement.service";

const KEYS = ["NODE_ENV", "KIORLY_BASE_URL", "KIORLY_API_URL", "KIORLY_API_BASE_URL", "KIORLY_MARKETPLACE_BASE_URL", "KIORLY_PASSPORT_BASE_URL", "KIORLY_OUTBOX_BASE_URL", "KIORLY_WEBHOOK_URL", "KIORLY_PASSPORT_MODE", "KIORLY_MODE", "KIORLY_WEBHOOK_SECRET"] as const;
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let fetched = [] as string[];
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.NODE_ENV = "production";
  fetched = [];
  globalThis.fetch = (async (u: unknown) => { fetched.push(String(u)); throw new Error("network must not be reached"); }) as typeof fetch;
});
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } globalThis.fetch = realFetch; });

const client = (kiorlyBaseUrl: string | null) => ({ key: "ck_1", webhookSecretEnc: seal("s3cret"), kiorlyBaseUrl, active: true });
const prismaWith = (kiorlyBaseUrl: string | null) => ({ integrationClient: { findFirst: async () => client(kiorlyBaseUrl) } });

describe("W484 lab call sites without a Kiorly host (production)", () => {
  it("app config: no webhook URL (was a loopback default); KIORLY_WEBHOOK_URL and the dev host outside production still work", () => {
    assert.equal(appConfig.kiorlyWebhookUrl(), null);
    process.env.KIORLY_WEBHOOK_URL = "https://hook.example/x";
    assert.equal(appConfig.kiorlyWebhookUrl(), "https://hook.example/x");
    delete process.env.KIORLY_WEBHOOK_URL; process.env.NODE_ENV = "development";
    assert.equal(appConfig.kiorlyWebhookUrl(), "http://localhost:4000/api/v1/webhooks/lab");
  });
  it("passport scan: conn is null without a host (PASSPORT_NOT_CONNECTED downstream); the stored host and the passport name still work", async () => {
    process.env.KIORLY_PASSPORT_MODE = "real";
    const mk = (h: string | null) => Object.assign(Object.create(PassportScanService.prototype), { prisma: prismaWith(h) }) as unknown as { conn(o: string): Promise<{ baseUrl: string } | null> };
    assert.equal(await mk(null).conn("o1"), null);
    assert.equal((await mk("https://stored.example/").conn("o1"))?.baseUrl, "https://stored.example");
    process.env.KIORLY_PASSPORT_BASE_URL = "https://passport.example/";
    assert.equal((await mk(null).conn("o1"))?.baseUrl, "https://passport.example");
  });
  it("outbox delivery: real mode without a host answers a typed failure (retryable) and sends nothing; with a stored host it targets that host", async () => {
    process.env.KIORLY_MODE = "real";
    const d = { orgId: "o1", body: "{}", eventId: "e1", eventType: "LabOrderResulted" };
    const none = await new WebhookTransport(prismaWith(null) as never).deliver(d);
    assert.equal(none.ok, false); assert.match(String(none.error), /KIORLY_NOT_CONFIGURED/); assert.deepEqual(fetched, []);
    const withHost = await new WebhookTransport(prismaWith("https://stored.example") as never).deliver(d);
    assert.equal(withHost.ok, false);
    assert.ok(fetched.length === 1 && String(fetched[0]).startsWith("https://stored.example/"), fetched.join());
  });
  it("commission statement: no Kiorly base (not the origin of a loopback webhook URL) so the statement stays not connected", async () => {
    process.env.KIORLY_MODE = "real";
    const svc = Object.assign(Object.create(CommissionStatementService.prototype), { prisma: { integrationClient: { findFirst: async () => ({ key: "ck_1", webhookSecretEnc: null, kiorlyBaseUrl: null }) } } }) as unknown as { target(o: string): Promise<unknown> };
    process.env.KIORLY_WEBHOOK_SECRET = "x";
    assert.equal(await svc.target("o1"), null);
    assert.deepEqual(fetched, []);
  });
});
