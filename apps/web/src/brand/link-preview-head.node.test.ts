import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

// Link previews: crawlers run no script and this app keeps the language in the browser (no language in the URL), so the shell carries one honest
// bilingual preview and the full brand icon set (Safari ignores SVG favicons).
const web = path.resolve(import.meta.dirname, "../..");
const html = readFileSync(path.join(web, "index.html"), "utf8");

describe("Lab shell head: favicon set and link preview", () => {
  it("links the SVG, ICO, touch icon and share image, and the files exist", () => {
    for (const href of ["/favicon.svg", "/favicon.ico", "/apple-touch-icon.png", "/og-image.png"]) {
      assert.ok(html.includes(href), href);
      assert.ok(existsSync(path.join(web, "public", href)), href);
    }
  });
  it("has a short bilingual description, og and twitter tags, and no legacy brand word", () => {
    for (const t of ["og:type", "og:site_name", "og:title", "og:description", "og:locale", "og:locale:alternate", "og:image", "og:image:alt"]) assert.match(html, new RegExp(`property="${t}"`), t);
    for (const t of ["twitter:card", "twitter:title", "twitter:description", "description"]) assert.match(html, new RegExp(`name="${t}"`), t);
    const d = /<meta name="description" content="([^"]*)"/.exec(html)![1]!;
    assert.match(d, /[\u0600-\u06FF]/); assert.ok(d.length <= 190, String(d.length));
    assert.doesNotMatch(html, new RegExp(["ki", "orex"].join(""), "i"));
  });
});
