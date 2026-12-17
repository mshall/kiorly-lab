import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { contrastWithWhite, publicProjection, publicQrUrl, robotsFor, safeReturnUrl, validateSlug, widgetOriginAllowed, type PortalRow } from "./portal-profile.core";

const row = (over: Partial<PortalRow> = {}): PortalRow => ({ slug: "synthetic-lab", status: "PUBLISHED", displayName: "Synthetic Lab", primaryColor: "#1E3A8A", logoAssetPath: null, poweredBy: true, services: [{ name: "CBC", priceMinor: 12000, currency: "EGP" }], hours: null, directions: null, publicContact: null, allowedWidgetOrigins: [], internalNotes: "secret", patientCount: 9, ...over });

describe("lab portal profile rules (same contract as the Clinic)", () => {
  it("slug rules", () => {
    assert.deepEqual(validateSlug("synthetic-lab"), { ok: true });
    assert.equal((validateSlug("a") as { reason: string }).reason, "FORMAT");
    assert.equal((validateSlug("a--b") as { reason: string }).reason, "DOUBLE_HYPHEN");
    assert.equal((validateSlug("passport") as { reason: string }).reason, "RESERVED");
    assert.equal((validateSlug("-bad") as { reason: string }).reason, "FORMAT");
  });
  it("projection is an allow-list and only for PUBLISHED", () => {
    assert.equal(publicProjection(row({ status: "DRAFT" })), null);
    assert.equal(publicProjection(row({ status: "UNPUBLISHED" })), null);
    const p = publicProjection(row())!;
    assert.ok(!JSON.stringify(p).includes("secret")); assert.ok(!("patientCount" in p));
    assert.equal(robotsFor("DRAFT"), "noindex,nofollow"); assert.equal(robotsFor("PUBLISHED"), "index,follow");
  });
  it("low-contrast brand colour falls back", () => {
    assert.ok(contrastWithWhite("#FFFF00") < 4.5);
    assert.equal((publicProjection(row({ primaryColor: "#FFFF00" }))!.brand as { primaryColor: string }).primaryColor, "#4338CA");
  });
  it("return urls, widget origins and QR carry no personal data", () => {
    assert.equal(safeReturnUrl("https://evil.test/x", ["lab.example"]), "/"); assert.equal(safeReturnUrl("//evil.test", []), "/");
    assert.equal(safeReturnUrl("https://lab.example/a", ["lab.example"]), "https://lab.example/a"); assert.equal(safeReturnUrl("/ok", []), "/ok");
    assert.equal(widgetOriginAllowed("https://a.example", ["https://a.example"]), true); assert.equal(widgetOriginAllowed(undefined, []), false);
    assert.equal(publicQrUrl("https://lab.test.kiorly.com", "synthetic-lab", "poster", "BR1"), "https://lab.test.kiorly.com/p/synthetic-lab?s=poster&b=BR1");
    assert.equal(publicQrUrl("https://x.test", "s-lab", "qr", "bad code"), "https://x.test/p/s-lab?s=qr");
  });
});
