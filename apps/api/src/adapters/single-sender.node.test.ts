import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * ADR-101 (single communication layer), Lab side: every SMS, WhatsApp, e-mail and push leaves the Lab through ONE of two seams, MessagingAdapter and
 * MobilePushAdapter. Each seam routes to the Kiorly hub when lab.comms_via_hub is on, and to the existing provider otherwise (until ADR-101 stage 6).
 * This scan fails when any other file imports a sending provider, so no direct sender can appear outside the seams.
 * Allowed: the seams themselves, and src/providers/* (the provider implementations and inbound status webhooks, which only parse).
 */
const src = join(__dirname, "..");
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "generated" ? [] : files(p)) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : []; });
const SENDERS = /from\s+"[^"]*providers\/(messaging-provider|push-provider|vendor-kit|vendors\/[^"]+)"/;
const SEAMS = new Set(["adapters/messaging.adapter.ts", "adapters/mobile-push.adapter.ts"]);

describe("ADR-101: no direct sender outside the two messaging seams", () => {
  it("only the seams (and the provider layer itself) import a sending provider", () => {
    const offenders = files(src).map((f) => relative(src, f)).filter((r) => !r.startsWith("providers/") && !SEAMS.has(r) && SENDERS.test(readFileSync(join(src, r), "utf8")));
    assert.deepEqual(offenders, []);
  });
  it("no module talks to a provider API host directly", () => {
    const HOSTS = /graph\.facebook\.com|api\.twilio\.com|fcm\.googleapis\.com|api\.push\.apple\.com|exp\.host|email\.[a-z0-9-]+\.amazonaws\.com|nodemailer/;
    const offenders = files(src).map((f) => relative(src, f)).filter((r) => !r.startsWith("providers/") && HOSTS.test(readFileSync(join(src, r), "utf8")));
    assert.deepEqual(offenders, []);
  });
  it("both seams carry the hub switch", () => {
    assert.match(readFileSync(join(src, "adapters/messaging.adapter.ts"), "utf8"), /sendViaHub/);
    assert.match(readFileSync(join(src, "adapters/mobile-push.adapter.ts"), "utf8"), /hub/i);
  });
});
