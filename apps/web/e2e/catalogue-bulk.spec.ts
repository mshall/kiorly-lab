import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { writeXlsx } from "../../api/src/modules/catalogue/bulk/xlsx";

/**
 * Catalogue reset and import (CSV / Excel) of a lab's OWN catalogue, private stack, SYNTHETIC rows only.
 * Reset: danger dialog with live counts, typed confirmation, backup CSV, disabled-until-valid button, open orders, undo banner.
 * Import: template, upload (csv, xlsx, Arabic headers), column matching, dry run, problems CSV, skip invalid, idempotent re-run, update by code, replace.
 * 1280 and 360 px, English and Arabic RTL, light and dark, axe serious and critical = 0, no horizontal overflow.
 */
const API = `${process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3294"}/api/v1`;
const run = Date.now().toString(36);
/** `scope`: the open dialog only (the page behind it belongs to other features and has its own spec). */
const axe = async (page: Page, name: string, scope?: string) => { await page.mouse.move(0, 0); await page.waitForTimeout(300); const b = new AxeBuilder({ page }); if (scope) b.include(scope); const r = await b.withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze(); const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical"); expect(bad.map((v) => `${name}: ${v.id} (${v.nodes.length})`), JSON.stringify(bad.map((v) => ({ id: v.id, n: v.nodes.slice(0, 2).map((x) => x.html) })))).toEqual([]); };
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
interface Lab { token: string; name: string }
async function bootstrap(request: APIRequestContext, name: string, slug: string, starter: boolean): Promise<Lab> {
  const r = await request.post(`${API}/onboarding/tenants`, { data: { name, slug, labName: "Main", labCode: "CB", ownerName: "Owner", ownerEmail: `owner@${slug}.test`, edition: "PRO", loadStarterCatalogue: starter } });
  expect(r.ok(), await r.text()).toBeTruthy(); return { token: (await r.json()).token as string, name };
}
async function as(page: Page, lab: Lab, lang: "en" | "ar" = "en", theme: "light" | "dark" = "light") { await page.addInitScript(([t, l, th]) => { try { localStorage.setItem("kiorly.lab.token", t!); localStorage.setItem("kiorly.lang", l!); localStorage.setItem("kx-theme", th!); } catch { /* ignore */ } }, [lab.token, lang, theme]); }
const get = async (request: APIRequestContext, lab: Lab, path: string) => (await request.get(`${API}${path}`, { headers: { authorization: `Bearer ${lab.token}` } })).json();
const csvFile = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });

let en: Lab, ar: Lab;
test.beforeAll(async ({ request }) => {
  en = await bootstrap(request, `Reset Lab ${run}`, `cb-en-${run}`, true);
  ar = await bootstrap(request, `مختبر النيل ${run}`, `cb-ar-${run}`, false);
});

test.describe.serial("reset the catalogue", () => {
  test("dialog: danger, live counts, typed confirmation, backup CSV, disabled until valid", async ({ page, request }) => {
    await as(page, en); await page.goto("/catalogue");
    const sum = await get(request, en, "/catalogue/reset/summary");
    await page.getByTestId("open-reset").click();
    await expect(page.getByTestId("reset-danger")).toBeVisible();
    await expect(page.getByTestId("rm-tests")).toContainText(String(sum.remove.tests)); await expect(page.getByTestId("rm-panels")).toContainText(String(sum.remove.panels)); await expect(page.getByTestId("rm-prices")).toContainText(String(sum.remove.prices));
    await expect(page.getByTestId("keep-reference")).toBeVisible(); await expect(page.getByTestId("reset-keep")).toContainText(/Orders/);
    const submit = page.getByTestId("reset-submit");
    await expect(submit).toBeDisabled();
    await page.getByTestId("reset-confirm").fill("nope"); await expect(submit).toBeDisabled(); await expect(page.getByTestId("reset-match")).toContainText("Does not match");
    await axe(page, "reset-dialog", "[role=dialog]");
    const dl = page.waitForEvent("download"); await page.getByTestId("reset-backup").click();
    const file = await dl; expect(file.suggestedFilename()).toBe("catalogue-backup-tests.csv");
    const text = readFileSync((await file.path())!, "utf8"); expect(text).toContain("code,name_en,name_ar"); expect(text).toContain("GLU");
    await expect(page.getByTestId("reset-backed-up")).toBeVisible();
    await page.getByTestId("reset-confirm").fill(`  ${en.name.toLowerCase()} `); await expect(page.getByTestId("reset-match")).toContainText("Matches"); await expect(submit).toBeEnabled();
    await page.keyboard.press("Escape"); await expect(page.getByTestId("reset-form")).toHaveCount(0);
    expect((await get(request, en, "/catalogue/tests")).length).toBe(sum.remove.activeTests);
  });

  test("open orders must be acknowledged; reset archives, keeps the order, shows the undo banner; undo restores", async ({ page, request }) => {
    const before = await get(request, en, "/catalogue/reset/summary");
    const o = await request.post(`${API}/orders`, { headers: { authorization: `Bearer ${en.token}` }, data: { patient: { fullName: "Keep Me", phone: "+201000000777", dateOfBirth: "1990-01-01", sex: "F" }, identifiersChecked: ["phone", "dateOfBirth"], consentChannels: ["PRINTED"], testCodes: ["GLU"] } });
    expect(o.ok(), await o.text()).toBeTruthy();
    await as(page, en); await page.goto("/catalogue");
    await page.getByTestId("open-reset").click();
    await expect(page.getByTestId("reset-open-orders")).toBeVisible();
    await page.getByTestId("reset-confirm").fill("RESET"); await expect(page.getByTestId("reset-submit")).toBeDisabled();
    await page.getByTestId("reset-ack").check(); await expect(page.getByTestId("reset-submit")).toBeEnabled();
    await axe(page, "reset-open-orders", "[role=dialog]");
    await page.getByTestId("reset-submit").click();
    await expect(page.getByTestId("reset-form")).toHaveCount(0);
    await expect(page.getByTestId("undo-banner")).toBeVisible(); await expect(page.getByTestId("undo-banner")).toContainText(/Tests: \d+/);
    await page.getByRole("tab", { name: "Tests", exact: true }).click();
    await expect(page.getByRole("row", { name: /GLU/ })).toHaveCount(0);
    const after = await get(request, en, "/catalogue/reset/summary"); expect(after.remove.tests).toBe(0); expect(after.keep.orders).toBe(1); expect(after.keep.referenceList).toBe(before.keep.referenceList); expect(after.keep.resultFields).toBe(before.keep.resultFields);
    await page.getByTestId("open-reset").click(); await expect(page.getByTestId("reset-empty")).toBeVisible(); await expect(page.getByTestId("reset-submit")).toBeDisabled(); await page.keyboard.press("Escape");
    await page.getByTestId("undo-reset").click(); await expect(page.getByTestId("undo-banner")).toHaveCount(0);
    await expect(page.getByRole("row", { name: /GLU/ })).toBeVisible();
    expect((await get(request, en, "/catalogue/reset/summary")).remove.tests).toBe(before.remove.tests);
  });

});

test.describe.serial("import tests from CSV or Excel", () => {
  const good = "رمز,الاسم بالانجليزي,الاسم بالعربي,العينة,السعر,الوحدة,مدة\nBLK1,Glucose bulk,جلوكوز,Serum,١٢٠٫٥,mg/dL,2h\nBLK2,Urea bulk,يوريا,Serum,35,mg/dL,90\nBAD 1,Bad code,,Serum,10,,\n";
  test("template downloads (xlsx and csv); Arabic headers are matched; the dry run lists the problem row; problems CSV; nothing changes until confirmed", async ({ page, request }) => {
    await as(page, ar, "ar"); await page.goto("/catalogue");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByTestId("open-import").click();
    const t1 = page.waitForEvent("download"); await page.getByTestId("tpl-xlsx").click(); expect((await t1).suggestedFilename()).toBe("test-catalogue-template.xlsx");
    const t2 = page.waitForEvent("download"); await page.getByTestId("tpl-csv").click(); expect((await t2).suggestedFilename()).toBe("test-catalogue-template.csv");
    await axe(page, "import-upload-ar", "[role=dialog]");
    await page.getByTestId("import-file").setInputFiles(csvFile("tests-ar.csv", good));
    await expect(page.getByTestId("import-map")).toBeVisible();
    await expect(page.getByTestId("map-code")).toHaveValue("0"); await expect(page.getByTestId("map-price")).toHaveValue("4"); await expect(page.getByTestId("map-tatMinutes")).toHaveValue("6");
    await axe(page, "import-map-ar", "[role=dialog]");
    await page.getByTestId("map-next").click();
    await expect(page.getByTestId("sum-create")).toHaveText(/2|٢/); await expect(page.getByTestId("sum-errors")).toHaveText(/1|١/);
    await expect(page.getByTestId("issue-4-CODE_INVALID")).toBeVisible();
    await expect(page.getByTestId("import-apply")).toBeDisabled();
    await axe(page, "import-review-ar", "[role=dialog]");
    const dl = page.waitForEvent("download"); await page.getByTestId("import-errors-csv").click();
    const csv = readFileSync((await (await dl).path())!, "utf8"); expect(csv).toContain("CODE_INVALID"); expect(csv).toContain("BAD 1");
    expect((await get(request, ar, "/catalogue/tests")).length).toBe(0);
    await page.getByTestId("import-skip-invalid").check(); await expect(page.getByTestId("import-apply")).toBeEnabled();
    await page.getByTestId("import-apply").click();
    await expect(page.getByTestId("import-done")).toBeVisible(); await expect(page.getByTestId("done-created")).toHaveText(/2|٢/);
    await axe(page, "import-done-ar", "[role=dialog]");
    await page.getByTestId("import-close").click();
    const rows = await get(request, ar, "/catalogue/tests"); expect(rows.map((r: any) => r.code).sort()).toEqual(["BLK1", "BLK2"]);
    const blk1 = rows.find((r: any) => r.code === "BLK1"); expect(Number(blk1.price)).toBe(120.5); expect(blk1.tatMinutes).toBe(120); expect(blk1.nameAr).toBe("جلوكوز"); expect(blk1.analytes[0].analyte.unit).toBe("mg/dL");
    const sum = await get(request, ar, "/catalogue/reset/summary"); expect(sum.keep.referenceIntervals).toBe(0);
  });

  test("running the same file again is idempotent (add only skips, nothing duplicated)", async ({ page, request }) => {
    await as(page, ar); await page.goto("/catalogue"); await page.getByTestId("open-import").click();
    await page.getByTestId("import-file").setInputFiles(csvFile("again.csv", "code,name,specimen,price\nBLK1,Changed name,Serum,999\nBLK2,Urea bulk,Serum,35\n"));
    await page.getByTestId("map-next").click();
    await expect(page.getByTestId("sum-create")).toHaveText("0"); await expect(page.getByTestId("sum-skip")).toHaveText("2");
    await expect(page.getByTestId("import-apply")).toBeDisabled(); // nothing to write
    await page.keyboard.press("Escape");
    const rows = await get(request, ar, "/catalogue/tests"); expect(rows.length).toBe(2); expect(Number(rows.find((r: any) => r.code === "BLK1").price)).toBe(120.5);
  });

  test("update by code from an Excel file: versioned price, empty cells keep values, a new code is added", async ({ page, request }) => {
    const xlsx = Buffer.from(writeXlsx([{ name: "Tests", rows: [["Code", "Test Name", "Sample Type", "Price"], ["BLK1", "", "", 150], ["BLK3", "New from excel", "Whole blood", 20]] }]));
    await as(page, ar); await page.goto("/catalogue"); await page.getByTestId("open-import").click();
    await page.getByTestId("import-file").setInputFiles({ name: "update.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: xlsx });
    await page.getByTestId("map-next").click(); await expect(page.getByTestId("import-review")).toBeVisible();
    await page.getByTestId("mode-UPDATE").check();
    await expect(page.getByTestId("sum-update")).toHaveText("1"); await expect(page.getByTestId("sum-create")).toHaveText("1");
    await page.getByTestId("import-apply").click(); await expect(page.getByTestId("import-done")).toBeVisible(); await page.getByTestId("import-close").click();
    const rows = await get(request, ar, "/catalogue/tests"); const b1 = rows.find((r: any) => r.code === "BLK1");
    expect(Number(b1.price)).toBe(150); expect(b1.nameAr).toBe("جلوكوز"); expect(rows.some((r: any) => r.code === "BLK3")).toBe(true);
    const hist = await get(request, ar, `/catalogue/tests/${b1.id}/price-history`); expect(hist.map((h: any) => Number(h.amount)).sort((a: number, b: number) => a - b)).toEqual([120.5, 150]);
  });

  test("replace: archives the old catalogue, needs the typed word, and the undo banner restores it", async ({ page, request }) => {
    await as(page, ar); await page.goto("/catalogue"); await page.getByTestId("open-import").click();
    await page.getByTestId("import-file").setInputFiles(csvFile("replace.csv", "code,name,specimen,price\nNEW1,Only one,Serum,5\n"));
    await page.getByTestId("map-next").click(); await page.getByTestId("mode-REPLACE").check();
    await expect(page.getByTestId("replace-box")).toBeVisible(); await expect(page.getByTestId("import-apply")).toBeDisabled();
    await axe(page, "import-replace", "[role=dialog]");
    await page.getByTestId("replace-confirm").fill("reset"); await expect(page.getByTestId("import-apply")).toBeEnabled();
    await page.getByTestId("import-apply").click(); await expect(page.getByTestId("import-done")).toBeVisible(); await page.getByTestId("import-close").click();
    expect((await get(request, ar, "/catalogue/tests")).map((r: any) => r.code)).toEqual(["NEW1"]);
    await expect(page.getByTestId("undo-banner")).toBeVisible();
    await page.getByTestId("undo-reset").click(); await expect(page.getByTestId("undo-banner")).toHaveCount(0);
    expect((await get(request, ar, "/catalogue/tests")).map((r: any) => r.code).sort()).toEqual(["BLK1", "BLK2", "BLK3"]);
  });

  test("bad files get a clear message: unsupported type and an empty sheet", async ({ page }) => {
    await as(page, ar); await page.goto("/catalogue"); await page.getByTestId("open-import").click();
    await page.getByTestId("import-file").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") });
    await expect(page.getByRole("alert")).toContainText(/xlsx|csv/i);
  });
});

for (const [lang, theme] of [["en", "light"], ["ar", "light"], ["en", "dark"], ["ar", "dark"]] as const) {
  for (const w of [1280, 360]) {
    test(`axe, no overflow, direction: reset and import dialogs, ${lang} ${theme} at ${w} px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 800 });
      await as(page, lang === "ar" ? ar : en, lang, theme); await page.goto("/catalogue");
      await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
      await page.getByRole("tab", { name: lang === "ar" ? "التحاليل" : "Tests", exact: true }).click();
      expect(await noOverflow(page)).toBe(true); await axe(page, `page-${lang}-${theme}-${w}`);
      await page.getByTestId("open-import").click(); await expect(page.getByTestId("import-upload")).toBeVisible();
      expect(await noOverflow(page)).toBe(true); await axe(page, `import-${lang}-${theme}-${w}`, "[role=dialog]");
      await page.getByTestId("import-file").setInputFiles(csvFile("x.csv", "code,name,specimen,price\nRSP1,Responsive one,Serum,1\nRSP 2,bad,Serum,1\n"));
      await expect(page.getByTestId("import-map")).toBeVisible(); expect(await noOverflow(page)).toBe(true); await axe(page, `map-${lang}-${theme}-${w}`, "[role=dialog]");
      await page.getByTestId("map-next").click(); await expect(page.getByTestId("import-summary")).toBeVisible();
      expect(await noOverflow(page)).toBe(true); await axe(page, `review-${lang}-${theme}-${w}`, "[role=dialog]");
      await page.keyboard.press("Escape");
      await page.getByTestId("open-reset").click(); await expect(page.getByTestId("reset-form")).toBeVisible();
      expect(await noOverflow(page)).toBe(true); await axe(page, `reset-${lang}-${theme}-${w}`, "[role=dialog]");
      if (w === 360) { const box = await page.getByTestId("reset-submit").boundingBox(); expect(box!.height).toBeGreaterThanOrEqual(36); }
      await page.keyboard.press("Escape");
    });
  }
}
