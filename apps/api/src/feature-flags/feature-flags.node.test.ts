import { CONTROL_PLANE_PRODUCT_KEY_HEADER, signSnapshot } from "@kiorly/contracts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FeatureFlagsService } from "./feature-flags.service";
import { FLAG_DEFINITIONS } from "./feature-flag-keys";
import { SafetyControlNotAFlagError, SAFETY_CONTROL_IDS } from "./safety-controls";
import { signControlRequest } from "./flag-snapshot";
import { verifyControlPlaneRequest } from "@kiorly/contracts";

const signed = (flags: object[], secret: string) => { const b = snap(flags); return { ...b, signature: signSnapshot(secret, b as never) }; };
const snap = (flags: object[]) => ({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: flags as never });

describe("feature flag evaluator (stub)", () => {
  it("defaults every flag ON when no snapshot is loaded, except launch-locked ones, which stay OFF until Kiorly marks their gate satisfied", () => {
    const s = new FeatureFlagsService();
    for (const f of FLAG_DEFINITIONS) assert.equal(s.isEnabled(f.key), !f.launchLocked, f.key);
    assert.deepEqual(s.evaluate("lab.comms_via_hub"), { key: "lab.comms_via_hub", enabled: false, scope: "dependency" }, "OFF through its launch-locked dependency");
    s.setSnapshot(snap([{ key: "kiorly.comms_ingress", launchLocked: true, gateSatisfied: true }, { key: "lab.comms_via_hub", launchLocked: true, gateSatisfied: true }]));
    assert.equal(s.isEnabled("lab.comms_via_hub"), true, "only with both gates satisfied");
  });

  it("global OFF reports scope and dependents go OFF with scope dependency", () => {
    const s = new FeatureFlagsService();
    s.setSnapshot(snap([{ key: "lab.module", values: { global: "OFF" } }]));
    assert.deepEqual(s.evaluate("lab.module"), { key: "lab.module", enabled: false, scope: "global" });
    assert.equal(s.evaluate("lab.analyzer_interfaces").scope, "dependency");
  });

  it("market and org OFF only affect that context", () => {
    const s = new FeatureFlagsService();
    s.setSnapshot(snap([{ key: "lab.analyzer_interfaces", values: { markets: { EG: "OFF" }, orgs: { o1: "OFF" } } }]));
    assert.equal(s.evaluate("lab.analyzer_interfaces", { market: "EG" }).scope, "market");
    assert.equal(s.evaluate("lab.analyzer_interfaces", { orgId: "o1" }).scope, "org");
    assert.equal(s.isEnabled("lab.analyzer_interfaces", { market: "SA", orgId: "o2" }), true);
  });

  it("launch-locked flag is OFF without gate evidence, ON with it", () => {
    const s = new FeatureFlagsService();
    s.setSnapshot(snap([{ key: "lab.analyzer_interfaces", launchLocked: true, gateSatisfied: false }]));
    assert.equal(s.evaluate("lab.analyzer_interfaces").scope, "launch-locked");
    s.setSnapshot(snap([{ key: "lab.analyzer_interfaces", launchLocked: true, gateSatisfied: true }]));
    assert.equal(s.isEnabled("lab.analyzer_interfaces"), true);
  });

  it("safety controls can never be evaluated as flags (ADR-025)", () => {
    const s = new FeatureFlagsService();
    for (const id of SAFETY_CONTROL_IDS) assert.throws(() => s.evaluate(id), SafetyControlNotAFlagError);
    assert.throws(() => s.evaluate("safety.anything"), SafetyControlNotAFlagError);
  });

  it("no flag key collides with a safety control", () => {
    for (const f of FLAG_DEFINITIONS) assert.ok(!SAFETY_CONTROL_IDS.includes(f.key) && !f.key.startsWith("safety."));
  });

  it("refresh keeps last good snapshot on failure and honours 304", async () => {
    process.env.KIORLY_FLAGS_URL = "http://localhost:4000/api/v1/control/v1/flags/snapshot";
    process.env.KIORLY_PRODUCT_KEY = "k";
    process.env.KIORLY_PRODUCT_SECRET = "s";
    const s = new FeatureFlagsService();
    const ok = await s.refresh((async () => new Response(JSON.stringify(signed([], "s")), { status: 200, headers: { etag: '"v1"' } })) as typeof fetch);
    assert.equal(ok, "updated");
    let sentEtag: string | null = null;
    const nm = await s.refresh((async (_u: unknown, init?: RequestInit) => { sentEtag = (init?.headers as Record<string, string>)["if-none-match"]; return new Response(null, { status: 304 }); }) as typeof fetch);
    assert.equal(nm, "not-modified");
    assert.equal(sentEtag, '"v1"');
    const bad = await s.refresh((async () => { throw new Error("down"); }) as typeof fetch);
    assert.equal(bad, "failed");
    assert.equal(s.getSnapshotVersion(), 1);
  });

  it("REGRESSION: the snapshot poll is signed exactly as Kiorly's control plane verifies it (ms timestamp, query-less path; ISO timestamps were a 401)", async () => {
    process.env.KIORLY_FLAGS_URL = "http://localhost:4000/api/v1/control/v1/flags/snapshot";
    process.env.KIORLY_PRODUCT_KEY = "ff_kiorly-lab_dev";
    process.env.KIORLY_PRODUCT_SECRET = "ff_dev_secret_change_me";
    const s = new FeatureFlagsService();
    let verified: unknown;
    const r = await s.refresh((async (u: URL, init?: RequestInit) => {
      verified = verifyControlPlaneRequest({ headers: init?.headers as Record<string, string>, method: "GET", path: u.pathname, body: "", secret: "ff_dev_secret_change_me" });
      assert.equal((init?.headers as Record<string, string>)[CONTROL_PLANE_PRODUCT_KEY_HEADER], "ff_kiorly-lab_dev");
      assert.equal(u.searchParams.get("product"), "kiorly-lab");
      return new Response(JSON.stringify(signed([], "ff_dev_secret_change_me")), { status: 200, headers: { etag: '"v1"' } });
    }) as unknown as typeof fetch);
    assert.equal(r, "updated");
    assert.deepEqual(verified, { ok: true });
  });

  it("signature is deterministic base64url", () => {
    const a = signControlRequest("s", { timestamp: "t", nonce: "n", method: "get", path: "/p" });
    assert.equal(a, signControlRequest("s", { timestamp: "t", nonce: "n", method: "GET", path: "/p" }));
    assert.match(a, /^[A-Za-z0-9_-]+$/);
  });
});

describe("Kiorly flag aliases", () => {
  it("lab.kiorly_bookings resolves to the stored key and reports it", () => {
    const s = new FeatureFlagsService();
    s.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.kiorly_bookings", values: { orgs: { o1: "OFF" } } }] as never });
    const d = s.evaluate("lab.kiorly_bookings", { orgId: "o1" });
    assert.equal(d.enabled, false);
    assert.equal(d.key, "lab.kiorly_bookings", "the OFF body keeps the stored key");
    assert.equal(s.isEnabled("lab.kiorly_bookings", { orgId: "o2" }), true);
  });
});
