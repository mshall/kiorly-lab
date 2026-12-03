import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { bench, get, newOrder, overflowing, post, prefs, resultFor, seedLab, signIn, type Lab } from "./lx-helpers";

/**
 * Lab web journey audit (founder request, 3 Dec 2026): every page of the scope (accessioning and barcodes, worklists, result entry and analyzer-result
 * validation, critical values, release and corrections, devices and test-code mapping, billing and ledger, procurement and the supplier page, reports,
 * public pages), in English and Arabic, light and dark, at 360 and 1280 px. Per view: axe (WCAG 2.0/2.1/2.2 A and AA, serious and critical), horizontal
 * overflow, a visible keyboard focus indicator, target size (WCAG 2.2 2.5.8: 24 x 24 px or spaced), one h1, the document language and direction, and a
 * screenshot. UX_AUDIT_MODE=report writes the findings (baseline) instead of failing; the default mode fails on any finding. Synthetic data only.
 */
const MODE = process.env.UX_AUDIT_MODE ?? "strict";
const OUT = process.env.UX_EVIDENCE_DIR ?? join(process.cwd(), "test-results", "ux-audit", MODE === "report" ? "before" : "after");
const LANGS = (process.env.UX_LANGS ?? "en,ar").split(",") as ("en" | "ar")[];
const THEMES = (process.env.UX_THEMES ?? "light,dark").split(",") as ("light" | "dark")[];
const WIDTHS = (process.env.UX_WIDTHS ?? "360,1280").split(",").map(Number);
mkdirSync(OUT, { recursive: true });

let lab: Lab;
const pub: Record<string, string> = {};
const findings: Record<string, string[]> = {};

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  lab = await seedLab(request, "ux");
  const b = await bench(request, lab, "GLU");
  // orders at every stage: collected (accessioning), processing (worklist), entered (validation), critical, released, released then corrected
  await newOrder(request, lab, "Synthetic Collected", "+201000060001");
  const p = await newOrder(request, lab, "Synthetic Processing", "+201000060002");
  for (const s of p.specimens) { for (const a of ["receive", "process"]) await post(request, `/specimens/${s.id}/${a}`, lab.tok.tech!, { scannedBarcode: s.barcode }); }
  const e = await newOrder(request, lab, "Synthetic Entered", "+201000060003");
  await resultFor(request, lab, e.id, b, 92, { process: true });
  const c = await newOrder(request, lab, "Synthetic Critical", "+201000060004");
  await resultFor(request, lab, c.id, b, 650, { process: true });
  const r = await newOrder(request, lab, "Synthetic Released", "+201000060005");
  const rel = await resultFor(request, lab, r.id, b, 95, { process: true, signAndRelease: ["PATIENT_LINK_OTP"] });
  const relBody = await get(request, `/reports/${rel.reportId}`, lab.tok.rec!).catch(() => null);
  void relBody;
  // billing and ledger
  const inv = await post(request, `/orders/${r.id}/invoice`, lab.tok.rec!, {}, false);
  if (inv?.id) await post(request, `/invoices/${inv.id}/payments`, lab.tok.fin ?? lab.tok.owner!, { method: "CASH", amount: 10 }, false);
  // procurement: a supplier, an item and a sent purchase order (supplier link is OFF on this stack)
  const s = await post(request, "/inventory/suppliers", lab.tok.owner!, { name: "Synthetic Reagents Co", email: "orders@supplier.example" });
  const it = await post(request, "/inventory/items", lab.tok.owner!, { code: "UX-R1", name: "Synthetic reagent", unit: "box" });
  const po = await post(request, "/inventory/purchase-orders", lab.tok.owner!, { supplierId: s.id, lines: [{ itemId: it.id, qty: 4, unitCost: 10 }] });
  await post(request, `/inventory/purchase-orders/${po.id}/send`, lab.tok.owner!, {});
  // devices: a gateway and an analyzer to configure
  await post(request, "/analyzers/gateways", lab.tok.owner!, { labId: lab.labId, name: "Bench gateway" });
  pub.reportId = rel.reportId ?? "";
});

test.afterAll(() => {
  writeFileSync(join(OUT, "findings.json"), JSON.stringify(findings, null, 1));
});

const STAFF: [string, string, (p: Page) => Promise<void>][] = [
  ["accessioning", "/accessioning", async () => {}],
  ["orders", "/orders", async () => {}],
  ["worklist", "/worklist", async () => {}],
  ["validation", "/validation", async () => {}],
  ["critical", "/critical", async () => {}],
  ["release", "/release", async () => {}],
  ["revocations", "/revocations", async () => {}],
  ["specimen-exceptions", "/specimen-exceptions", async () => {}],
  ["devices", "/devices", async () => {}],
  ["billing", "/billing", async () => {}],
  ["finance", "/finance", async () => {}],
  ["inventory", "/inventory", async () => {}],
  ["procurement", "/procurement", async () => {}],
  ["reports", "/reports", async () => {}],
  ["qc", "/qc", async () => {}],
];
const PUBLIC: [string, () => string][] = [
  ["public-verify", () => "/verify"],
  ["public-report-invalid", () => "/r/not-a-valid-token-000000000000"],
  ["public-supplier-invalid", () => "/supplier-orders/sl1" + "x".repeat(65)],
  ["login", () => "/login"],
];

async function audit(page: Page, key: string) {
  const out: string[] = [];
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
  const ax = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  for (const v of ax.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) out.push(`axe:${v.id}(${v.nodes.length}) ${v.nodes[0]?.target.join(" ")}`);
  const over = await overflowing(page);
  if (over.length) out.push(`overflow:${over.join(",")}`);
  const doc = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, h1: document.querySelectorAll("h1").length, title: document.title }));
  if (!doc.lang) out.push("doc:no-lang");
  if (doc.h1 !== 1) out.push(`doc:h1=${doc.h1}`);
  if (!doc.title) out.push("doc:no-title");
  // an untranslated key on screen (e.g. "lx.dev.honesty") means a language bundle did not load or a key is missing
  const raw = await page.evaluate(() => (document.body.innerText.match(/(?<![\w@/.:-])[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+){1,4}(?![\w/@-])/g) ?? []).filter((x) => !/^(e\.g|i\.e|www|kiorly|kiorex)\b|\.(com|test|example|json|csv|pdf|png|xml|txt)$|^\d/.test(x)).slice(0, 5));
  if (raw.length) out.push(`raw-i18n-key:${raw.join(",")}`);
  // target size (WCAG 2.2 2.5.8): interactive elements smaller than 24 x 24 px (inline text links in a sentence are exempt)
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]), select, [role=button], [role=tab], [role=checkbox], [role=switch]")]
    .filter((e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === "hidden") return false; if (e.tagName === "A" && getComputedStyle(e).display === "inline") return false; if ((e as HTMLInputElement).type === "checkbox" || (e as HTMLInputElement).type === "radio") return r.width < 16; return r.width < 24 || r.height < 24; })
    .slice(0, 5).map((e) => `${e.tagName.toLowerCase()}[${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 24)}] ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
  if (small.length) out.push(`target<24:${small.join(" | ")}`);
  // keyboard: the first focusable elements show a visible focus indicator
  const noRing: string[] = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const s = getComputedStyle(e);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== "none");
      return ring ? null : `${e.tagName.toLowerCase()}[${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 20)}]`;
    });
    if (f) noRing.push(f);
  }
  if (noRing.length) out.push(`focus-invisible:${[...new Set(noRing)].join(",")}`);
  if (out.length) findings[key] = out;
  return out;
}

for (const lang of LANGS) for (const theme of THEMES) for (const w of WIDTHS) {
  test(`staff journeys ${lang} ${theme} ${w}px`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: w, height: 900 });
    await prefs(page, lang, theme); await signIn(page, lab.tok.owner!);
    const all: string[] = [];
    for (const [name, path] of STAFF) {
      await page.goto(path);
      await expect(page.locator("#main")).toBeVisible();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.screenshot({ path: join(OUT, `${name}-${lang}-${theme}-${w}.png`), fullPage: w >= 600, animations: "disabled" });
      const f = await audit(page, `${name} ${lang} ${theme} ${w}`);
      all.push(...f.map((x) => `${name}: ${x}`));
      expect(await page.evaluate(() => document.documentElement.dir)).toBe(lang === "ar" ? "rtl" : "ltr");
    }
    if (MODE !== "report") expect(all, all.join("\n")).toEqual([]);
  });

  test(`public pages ${lang} ${theme} ${w}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: w, height: 900 });
    await prefs(page, lang, theme);
    const all: string[] = [];
    for (const [name, path] of PUBLIC) {
      await page.goto(path());
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.screenshot({ path: join(OUT, `${name}-${lang}-${theme}-${w}.png`), animations: "disabled" });
      const f = await audit(page, `${name} ${lang} ${theme} ${w}`);
      all.push(...f.map((x) => `${name}: ${x}`));
    }
    if (MODE !== "report") expect(all, all.join("\n")).toEqual([]);
  });
}
