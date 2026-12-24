import { expect, test } from "@playwright/test";
import { bench, newOrder, prefs, resultFor, seedLab, signIn } from "./lx-helpers";

/**
 * W234/W282 clinical orientation: a result value and its unit read as one left-to-right group ("92 mg/dL") in Arabic too, and the digits stay Western.
 * Result values are never mirrored with the page direction. Synthetic data on the private lx stack (`playwright.lx.config.ts`).
 */
test("a result value is left of its unit in English and Arabic (validation queue)", async ({ page, request }) => {
  test.setTimeout(200_000);
  const lab = await seedLab(request, "orient");
  const b = await bench(request, lab, "GLU");
  const o = await newOrder(request, lab, "Synthetic Orientation", "+201000060011");
  await resultFor(request, lab, o.id, b, 92, { process: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const lang of ["en", "ar"] as const) {
    await prefs(page, lang, "light"); await signIn(page, lab.tok.owner!);
    await page.goto("/validation");
    const value = page.getByTestId("result-value").first();
    const unit = page.getByTestId("result-unit").first();
    await expect(value).toHaveText("92");
    await expect(page.getByTestId("result-value-unit").first()).toHaveAttribute("dir", "ltr");
    const [v, u] = [await value.boundingBox(), await unit.boundingBox()];
    expect(v && u && v.x < u.x, `${lang}: value (x=${v?.x}) must be left of the unit (x=${u?.x})`).toBe(true);
    expect(await page.locator("html").getAttribute("dir")).toBe(lang === "ar" ? "rtl" : "ltr");
  }
});
