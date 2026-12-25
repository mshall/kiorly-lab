// W454: Business-without-Marketplace. A production deployment with no Kiorly host configured must say so, not talk to a loopback address.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { marketplaceConfigured } from "./kiorly-connect.core";
import { MarketplaceConnectService } from "./kiorly-connect.service";

describe("W454 marketplaceConfigured", () => {
  it("production with no host is not configured; an explicit host (either variable) is", () => {
    assert.equal(marketplaceConfigured({ NODE_ENV: "production" }), false);
    assert.equal(marketplaceConfigured({ NODE_ENV: "production", KIORLY_BASE_URL: "   " }), false);
    assert.equal(marketplaceConfigured({ NODE_ENV: "production", KIORLY_BASE_URL: "https://kiorly.example" }), true);
    assert.equal(marketplaceConfigured({ NODE_ENV: "production", KIORLY_API_URL: "https://kiorly.example/api/v1" }), true);
  });
  it("outside production the local default host still counts as configured (developer convenience)", () => {
    assert.equal(marketplaceConfigured({}), true);
    assert.equal(marketplaceConfigured({ NODE_ENV: "development" }), true);
    assert.equal(marketplaceConfigured({ NODE_ENV: "test" }), true);
  });
});

describe("W454 connection request without a Kiorly host", () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, b: process.env.KIORLY_BASE_URL, a: process.env.KIORLY_API_URL };
  afterEach(() => {
    for (const [k, v] of [["NODE_ENV", saved.NODE_ENV], ["KIORLY_BASE_URL", saved.b], ["KIORLY_API_URL", saved.a]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  // No dependencies are needed: the refusal happens before anything is read or written.
  const svc = Object.create(MarketplaceConnectService.prototype) as MarketplaceConnectService;
  const user = { orgId: "o1", staffId: "u1" } as never;
  it("answers KIORLY_NOT_CONFIGURED (409) before reading, creating or sending anything", async () => {
    process.env.NODE_ENV = "production"; delete process.env.KIORLY_BASE_URL; delete process.env.KIORLY_API_URL;
    await assert.rejects(svc.request(user, {}), (e: { getStatus?: () => number; getResponse?: () => { code?: string } }) => e.getStatus?.() === 409 && JSON.stringify(e.getResponse?.()).includes("KIORLY_NOT_CONFIGURED"));
  });
  it("with a host configured the guard lets the request through (it then fails later on the missing dependencies, not with KIORLY_NOT_CONFIGURED)", async () => {
    process.env.NODE_ENV = "production"; process.env.KIORLY_BASE_URL = "https://kiorly.example";
    await assert.rejects(svc.request(user, {}), (e: Error) => !JSON.stringify((e as { getResponse?: () => unknown }).getResponse?.() ?? e.message).includes("KIORLY_NOT_CONFIGURED"));
  });
});
