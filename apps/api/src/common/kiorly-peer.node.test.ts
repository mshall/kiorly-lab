// W484 D1 (Lab): one config name must not serve three peers; production with nothing configured has no host, never loopback.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KIORLY_DEV_HOST, kiorlyPeerBase, type KiorlyPeer } from "./kiorly-peer";

const peers: KiorlyPeer[] = ["marketplace", "passport", "outbox"];
describe("W484 kiorlyPeerBase", () => {
  it("production with nothing configured is null for every peer (no loopback)", () => {
    for (const p of peers) { assert.equal(kiorlyPeerBase(p, null, { NODE_ENV: "production" }), null); assert.equal(kiorlyPeerBase(p, "  ", { NODE_ENV: "production", KIORLY_BASE_URL: " " }), null); }
  });
  it("non-production keeps the developer loopback host", () => {
    for (const p of peers) { assert.equal(kiorlyPeerBase(p, null, {}), KIORLY_DEV_HOST); assert.equal(kiorlyPeerBase(p, undefined, { NODE_ENV: "test" }), KIORLY_DEV_HOST); }
  });
  it("backward compatible: stored host, then KIORLY_BASE_URL, then KIORLY_API_URL (trailing slash and /api/v1 stripped)", () => {
    const prod = { NODE_ENV: "production" };
    assert.equal(kiorlyPeerBase("passport", "https://stored.example/", prod), "https://stored.example");
    assert.equal(kiorlyPeerBase("passport", null, { ...prod, KIORLY_BASE_URL: "https://base.example/" }), "https://base.example");
    assert.equal(kiorlyPeerBase("outbox", null, { ...prod, KIORLY_API_URL: "https://api.example/api/v1" }), "https://api.example");
    assert.equal(kiorlyPeerBase("outbox", "https://stored.example", { ...prod, KIORLY_BASE_URL: "https://base.example" }), "https://stored.example");
  });
  it("each peer has its own name and it wins over the stored host and the generic names, without leaking to the other peers", () => {
    const env = { NODE_ENV: "production", KIORLY_BASE_URL: "https://generic.example", KIORLY_PASSPORT_BASE_URL: "https://passport.example" };
    assert.equal(kiorlyPeerBase("passport", "https://stored.example", env), "https://passport.example");
    assert.equal(kiorlyPeerBase("outbox", "https://stored.example", { ...env, KIORLY_OUTBOX_BASE_URL: "https://ob.example" }), "https://ob.example");
    assert.equal(kiorlyPeerBase("marketplace", null, env), "https://generic.example");
    assert.equal(kiorlyPeerBase("outbox", null, env), "https://generic.example");
    assert.equal(kiorlyPeerBase("marketplace", null, { NODE_ENV: "production", KIORLY_MARKETPLACE_BASE_URL: "https://mp.example/" }), "https://mp.example");
  });
});

import { kiorlyOutboxUrl } from "./kiorly-peer";
describe("W484 kiorlyOutboxUrl", () => {
  const P = "/api/v1/webhooks/lab";
  it("production with nothing configured has no delivery URL (the generic base name does not become an outbox target)", () => {
    assert.equal(kiorlyOutboxUrl(P, null, { NODE_ENV: "production" }), null);
    assert.equal(kiorlyOutboxUrl(P, "", { NODE_ENV: "production", KIORLY_BASE_URL: "https://generic.example" }), null);
  });
  it("order unchanged: stored host, then KIORLY_WEBHOOK_URL, then the developer host outside production", () => {
    assert.equal(kiorlyOutboxUrl(P, "https://stored.example/", { NODE_ENV: "production", KIORLY_WEBHOOK_URL: "https://hook.example/x" }), `https://stored.example${P}`);
    assert.equal(kiorlyOutboxUrl(P, null, { NODE_ENV: "production", KIORLY_WEBHOOK_URL: "https://hook.example/x" }), "https://hook.example/x");
    assert.equal(kiorlyOutboxUrl(P, null, {}), `http://localhost:4000${P}`);
  });
  it("the explicit outbox name wins over the stored host", () => {
    assert.equal(kiorlyOutboxUrl(P, "https://stored.example", { NODE_ENV: "production", KIORLY_OUTBOX_BASE_URL: "https://outbox.example/" }), `https://outbox.example${P}`);
  });
});
