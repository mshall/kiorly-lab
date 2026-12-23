import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

/**
 * The inline boot script in index.html sets <html lang dir> before first paint. It must agree with the language i18n.ts chooses at start-up
 * (saved ar/en, else the first ar/en entry of navigator.languages, else Arabic); otherwise an English browser first paints RTL and the page flips to LTR
 * once React starts (a visible flash, and a race for anything that reads `dir` early, e.g. the sign-in Playwright suite).
 */
const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
function boot(store: Record<string, string>, languages: string[] | undefined, language = "en-US") {
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string>, classList: { add: () => undefined }, lang: "en", dir: "ltr" };
  vm.runInNewContext(script, {
    document: { documentElement: root },
    localStorage: { getItem: (k: string) => store[k] ?? null },
    matchMedia: () => ({ matches: false }),
    navigator: { languages, language },
  });
  return { lang: root.lang, dir: root.dir };
}
afterEach(() => undefined);

describe("pre-paint language/direction matches the app's start-up language", () => {
  it("English browser, nothing saved: LTR English from the first paint", () => {
    assert.deepEqual(boot({}, ["en-US", "en"]), { lang: "en", dir: "ltr" });
  });
  it("Arabic browser, nothing saved: RTL Arabic", () => {
    assert.deepEqual(boot({}, ["ar-EG", "en"]), { lang: "ar", dir: "rtl" });
  });
  it("first supported entry wins (fr then ar -> ar)", () => {
    assert.deepEqual(boot({}, ["fr-FR", "ar"]), { lang: "ar", dir: "rtl" });
  });
  it("browser says neither: Arabic default, as i18n.ts", () => {
    assert.deepEqual(boot({}, ["de-DE"]), { lang: "ar", dir: "rtl" });
  });
  it("a saved choice wins over the browser", () => {
    assert.deepEqual(boot({ "kiorly.lang": "ar" }, ["en-US"]), { lang: "ar", dir: "rtl" });
    assert.deepEqual(boot({ "kiorly.lang": "en" }, ["ar"]), { lang: "en", dir: "ltr" });
  });
  it("falls back to navigator.language when navigator.languages is missing", () => {
    assert.deepEqual(boot({}, undefined, "en-GB"), { lang: "en", dir: "ltr" });
  });
});
