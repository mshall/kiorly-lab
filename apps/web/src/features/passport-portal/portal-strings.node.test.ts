import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asPortalLocale, isRtl, PORTAL_LOCALES, PORTAL_STRINGS, safeColor, safeLogoSrc, telHref } from "./portal-strings";

describe("public page strings and guards", () => {
  it("every locale has every key, non-empty, translated", () => {
    const keys = Object.keys(PORTAL_STRINGS.en);
    for (const l of PORTAL_LOCALES) {
      assert.deepEqual(Object.keys(PORTAL_STRINGS[l]).sort(), [...keys].sort(), l);
      for (const k of keys) assert.ok((PORTAL_STRINGS[l] as unknown as Record<string, string>)[k].trim().length > 0, `${l}.${k}`);
    }
    assert.notEqual(PORTAL_STRINGS.ar.services, PORTAL_STRINGS.en.services);
    assert.notEqual(PORTAL_STRINGS.fr.loading, PORTAL_STRINGS.en.loading);
    assert.notEqual(PORTAL_STRINGS.es.loading, PORTAL_STRINGS.en.loading);
  });
  it("direction and locale fallback", () => {
    assert.equal(isRtl("ar"), true); assert.equal(isRtl("fr"), false);
    assert.equal(asPortalLocale("ar-EG"), "ar"); assert.equal(asPortalLocale("de"), "en"); assert.equal(asPortalLocale(null), "en");
  });
  it("tel link only for a plain phone number; logo only same-site or https; colour must be a 6-digit hex", () => {
    assert.equal(telHref("+20 100 123 4567"), "tel:+201001234567");
    assert.equal(telHref("javascript:alert(1)"), null); assert.equal(telHref("a@b.com"), null);
    assert.equal(safeLogoSrc("/assets/logo.png"), "/assets/logo.png"); assert.equal(safeLogoSrc("//evil.test/x.png"), null);
    assert.equal(safeLogoSrc("javascript:x"), null); assert.equal(safeLogoSrc("http://x.test/a.png"), null);
    assert.equal(safeColor("#112233"), "#112233"); assert.equal(safeColor("red;background:url(x)"), "#4338CA");
  });
});
