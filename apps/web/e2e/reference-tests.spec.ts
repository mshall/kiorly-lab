import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { FakeFeed } from "./fake-reference-feed";

/**
 * Reference tests (LOINC) in the Lab (ADR-063), private stack, fake signed feed, SYNTHETIC rows labelled TEST:
 * empty state with the LOINC notice -> the platform publishes -> Update now -> read-only list with release, source and as-of -> adopt with the lab's own price -> the test is in the catalogue.
 * 1280 and 360 px, English and Arabic RTL, light and dark, axe serious and critical = 0.
 */
const API = `${process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3293"}/api/v1`;
const slug = `rt${Date.now().toString(36)}`;
const feed = new FakeFeed("LAB_LOINC", Number(process.env.REF_E2E_FEED_PORT ?? 4293));
const test_ = (code: string, nameEn: string, nameAr: string | null = null, payload: Record<string, unknown> = {}) => ({ itemKey: code, code, nameEn, nameAr, payload: { loincNum: code, longCommonName: nameEn, component: `TEST COMPONENT ${code}`, system: "Ser/Plas", scale: "Qn", class: "CHEM", exampleUcumUnits: "mg/dL", loincStatus: "ACTIVE", loincVersion: "TEST 0.0", ...payload } });
const axe = async (page: Page, name: string) => { await page.mouse.move(0, 0); await page.waitForTimeout(300); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze(); const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical"); expect(bad.map((v) => `${name}: ${v.id} (${v.nodes.length})`), JSON.stringify(bad.map((v) => ({ id: v.id, n: v.nodes.slice(0, 2).map((x) => x.html) })))).toEqual([]); };
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
let token = "";
async function as(page: Page, lang: "en" | "ar" = "en", theme: "light" | "dark" = "light") { await page.addInitScript(([t, l, th]) => { try { localStorage.setItem("kiorly.lab.token", t!); localStorage.setItem("kiorly.lang", l!); localStorage.setItem("kx-theme", th!); } catch { /* ignore */ } }, [token, lang, theme]); }
async function bootstrap(request: APIRequestContext) {
  const r = await request.post(`${API}/onboarding/tenants`, { data: { name: "Reference E2E Lab", slug, labName: "Main", labCode: "REF", ownerName: "Owner", ownerEmail: `owner@${slug}.test`, edition: "PRO", loadStarterCatalogue: false } });
  expect(r.ok(), await r.text()).toBeTruthy(); token = (await r.json()).token as string;
}

test.describe.serial("reference tests: empty, sync, read-only, adopt", () => {
  test.beforeAll(async ({ request }) => { await feed.start(); await bootstrap(request); });
  test.afterAll(async () => { await feed.stop(); });

  test("empty first: the LOINC notice is already there, the default tab says the list is not loaded", async ({ page }) => {
    await as(page); await page.goto("/catalogue");
    await expect(page.getByTestId("reference-tests")).toBeVisible();
    await expect(page.getByTestId("loinc-notice")).toContainText("This material contains content from LOINC");
    await expect(page.getByTestId("ref-empty")).toContainText(/has not been loaded yet|not connected/i);
    await expect(page.getByTestId("read-only-badge")).toBeVisible();
    await axe(page, "empty");
  });

  test("the platform publishes, Update now pulls it: read-only list with release, licence and as-of; third-party notice; search in Arabic", async ({ page }) => {
    feed.publish([test_("990011-9", "TEST analyte A", "اختبار تحليل أ"), test_("990021-8", "TEST analyte B", null, { class: "HEM/BC", system: "Bld", exampleUcumUnits: "g/dL" }), test_("990041-6", "TEST survey item D", null, { class: "SURVEY.TEST", externalCopyrightNotice: "TEST third-party notice" })]);
    await as(page); await page.goto("/catalogue");
    await page.getByTestId("ref-sync-now").click();
    await expect(page.getByTestId("ref-row-990011-9")).toBeVisible();
    await expect(page.getByTestId("ref-version")).toContainText("TEST 0.0"); await expect(page.getByTestId("ref-asof")).toContainText("2026-11-01");
    await expect(page.getByTestId("loinc-notice")).toContainText("TEST 0.0");
    await expect(page.getByTestId("third-party-990041-6")).toContainText("TEST third-party notice");
    await page.getByTestId("ref-search").fill("تحليل");
    await expect(page.getByTestId("ref-row-990011-9")).toBeVisible(); await expect(page.getByTestId("ref-row-990021-8")).toHaveCount(0);
    await page.getByTestId("ref-search").fill("");
    await expect(page.getByTestId("reference-tests").getByRole("button", { name: /edit|delete|remove/i })).toHaveCount(0);
  });

  test("adopt: the lab keeps its own code, price and specimen; the test appears in the catalogue with its LOINC code", async ({ page }) => {
    await as(page); await page.goto("/catalogue");
    await page.getByTestId("adopt-990011-9").click();
    await expect(page.getByTestId("adopt-submit")).toBeDisabled(); // price is the lab's and required
    await page.getByTestId("adopt-code").fill("TST-A"); await page.getByTestId("adopt-price").fill("42.5");
    await expect(page.getByTestId("third-party-notice")).toHaveCount(0);
    await axe(page, "adopt-dialog");
    await page.getByTestId("adopt-submit").click();
    await expect(page.getByTestId("ref-row-990011-9")).toContainText(/In my catalogue/);
    await expect(page.getByTestId("adopt-990011-9")).toHaveCount(0);
    await page.getByRole("tab", { name: "Tests", exact: true }).click();
    await expect(page.getByTestId("loinc-TST-A")).toContainText("990011-9");
    await expect(page.getByRole("row", { name: /TST-A/ })).toContainText("42.5");
    await page.getByRole("tab", { name: /Reference tests/ }).click();
    await page.getByTestId("adopt-990041-6").click();
    await expect(page.getByTestId("third-party-notice")).toContainText("TEST third-party notice");
  });

  for (const [lang, theme] of [["en", "light"], ["ar", "light"], ["en", "dark"], ["ar", "dark"]] as const) {
    for (const w of [1280, 360]) {
      test(`axe, no overflow, direction: ${lang} ${theme} at ${w} px`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: 900 });
        await as(page, lang, theme); await page.goto("/catalogue");
        await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
        await expect(page.getByTestId("ref-row-990021-8")).toBeVisible();
        expect(await noOverflow(page)).toBe(true); await axe(page, `list-${lang}-${theme}-${w}`);
        await page.getByTestId("adopt-990021-8").click();
        expect(await noOverflow(page)).toBe(true); await axe(page, `adopt-${lang}-${theme}-${w}`);
        await page.keyboard.press("Escape");
      });
    }
  }
});
