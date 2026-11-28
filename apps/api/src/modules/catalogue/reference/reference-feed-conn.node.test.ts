import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { feedConn } from "./reference-sync";

const URL_ = "https://api.example.test/api/v1/reference/v1";
describe("reference feed connection (dedicated credential, no fallback to the plan-price pair)", () => {
  it("uses the dedicated reference feed client", () => {
    const c = feedConn({ KIOREX_REFERENCE_FEED_URL: URL_, KIOREX_REFERENCE_FEED_CLIENT_KEY: "rf-client-key-01", KIOREX_REFERENCE_FEED_CLIENT_SECRET: "x".repeat(32) });
    assert.equal(c?.scheme, "client"); assert.equal(c?.key, "rf-client-key-01"); assert.equal(c?.baseUrl, URL_);
  });
  it("refuses a short key or secret", () => {
    assert.equal(feedConn({ KIOREX_REFERENCE_FEED_URL: URL_, KIOREX_REFERENCE_FEED_CLIENT_KEY: "short", KIOREX_REFERENCE_FEED_CLIENT_SECRET: "x".repeat(32) }), null);
    assert.equal(feedConn({ KIOREX_REFERENCE_FEED_URL: URL_, KIOREX_REFERENCE_FEED_CLIENT_KEY: "rf-client-key-01", KIOREX_REFERENCE_FEED_CLIENT_SECRET: "x".repeat(31) }), null);
  });
  it("never falls back to the plan-price pair", () => {
    assert.equal(feedConn({ KIOREX_REFERENCE_FEED_URL: URL_, KIOREX_PLANS_ADMIN_CLIENT_KEY: "plans-admin-key", KIOREX_PLANS_ADMIN_CLIENT_SECRET: "y".repeat(40) }), null);
  });
  it("prefers a control-plane product key when the product has one", () => {
    assert.equal(feedConn({ KIOREX_REFERENCE_FEED_URL: URL_, KIOREX_PRODUCT_KEY: "pk", KIOREX_PRODUCT_SECRET: "ps", KIOREX_REFERENCE_FEED_CLIENT_KEY: "rf-client-key-01", KIOREX_REFERENCE_FEED_CLIENT_SECRET: "x".repeat(32) })?.scheme, "product-key");
  });
});
