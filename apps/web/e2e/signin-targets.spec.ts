import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * W234 F10 / F05 (Lab slice): every standalone link, button and tab on the public sign-in surfaces has a hit area of at least 24x24 CSS px
 * (WCAG 2.2 SC 2.5.8) in English and Arabic at desktop and phone width, and axe at WCAG 2.2 AA finds no serious or critical issue.
 * Runs through `playwright.signin.config.ts` (the existing web-e2e CI step); no new job. The API config answer is mocked, nothing real is contacted.
 */
const CFG = "**/api/v1/auth/config*";
const PUBLIC_ROUTES = ["/login", "/forgot-password", "/onboarding"] as const;
const SELECTOR = "a[href], button, [role=tab], [role=button]";

async function mockConfig(page: Page) {
  await page.route(CFG, (r) => r.fulfill({ json: { localLogin: true, passport: { issuer: "http://localhost:4400", clientId: "x", authorizationEndpoint: "http://localhost:4400/auth", scope: "openid", endSession: true }, passportAvailable: true, defaultMethod: "PASSWORD" } }));
}

/** Visible interactive targets under 24 px in either dimension, described for the failure message. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && (r.width < 24 || r.height < 24);
  }).map((e) => { const r = e.getBoundingClientRect(); return `${e.tagName.toLowerCase()} "${(e.textContent ?? e.getAttribute("aria-label") ?? "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`; }), SELECTOR);
}

for (const lang of ["en", "ar"] as const) {
  for (const width of [1024, 360]) {
    test.describe(`${lang} ${width}px`, () => {
      test.use({ locale: lang, viewport: { width, height: width < 768 ? 740 : 900 } });
      for (const route of PUBLIC_ROUTES) {
        test(`${route}: no target under 24 px and axe WCAG 2.2 AA clean`, async ({ page }) => {
          await mockConfig(page);
          await page.addInitScript((l) => { try { localStorage.setItem("i18nextLng", l); } catch { /* ignore */ } }, lang);
          await page.goto(route);
          await expect(page.locator("main, #main").first()).toBeVisible();
          await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
          await page.waitForTimeout(600); // page-in cross-fade must finish before layout and contrast are measured
          expect(await smallTargets(page)).toEqual([]);
          const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
          expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id} x${v.nodes.length}`)).toEqual([]);
        });
      }
    });
  }
}
