import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { prefs, seedLab, signIn } from "./lx-helpers";

/**
 * W234 F22 (lone-worker SOS): the SOS confirmation is an accessible dialog, not a native `window.confirm`. Cancel takes the first focus, Escape and Cancel send nothing,
 * Confirm sends exactly one SOS. The route answer is a synthetic fixture; the SOS call is intercepted, so nothing is delivered. Runs on the private lx stack.
 */
const stop = () => ({
  id: "hc-w282", status: "ARRIVED", routeSequence: 1, slotStart: "2026-12-25T09:00:00.000Z", slotEnd: "2026-12-25T10:00:00.000Z", addressMasked: true, districtId: "D1", contactPhone: null,
  order: { id: "o1", patient: { fullName: "Synthetic Patient" }, items: [{ id: "i1", test: { code: "GLU", fastingRequired: true } }], specimens: [] },
});

for (const lang of ["en", "ar"] as const) {
  test(`SOS asks in a dialog (${lang})`, async ({ page, request }) => {
    test.setTimeout(120_000);
    const lab = await seedLab(request, "sos");
    await page.setViewportSize({ width: 360, height: 740 });
    let native = 0; let sent = 0;
    page.on("dialog", (d) => { native++; void d.dismiss(); });
    await page.route("**/api/v1/home-collections/my-route*", (r) => r.fulfill({ json: [stop()] }));
    await page.route("**/api/v1/home-collections/*/sos", (r) => { sent++; return r.fulfill({ json: { delivered: true } }); });
    await prefs(page, lang, "light"); await signIn(page, lab.tok.owner!);
    await page.goto("/phleb");
    const open = page.getByTestId("sos-open");
    await expect(open).toBeVisible();
    // 1) Cancel: nothing is sent
    await open.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("sos-cancel")).toBeFocused();
    if (process.env.UX_EVIDENCE_DIR) await page.screenshot({ path: `${process.env.UX_EVIDENCE_DIR}/sos-dialog-${lang}-360.png` });
    const ax = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(ax.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
    for (const id of ["sos-cancel", "sos-send"]) { const b = await page.getByTestId(id).boundingBox(); expect(b!.height, id).toBeGreaterThanOrEqual(44); }
    await page.getByTestId("sos-cancel").click();
    await expect(dialog).toBeHidden(); await expect(open).toBeFocused();
    // the safety panel itself: no label is clipped by its button, and the emergency numbers and every control are at least 24 px
    const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="region"] button')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent?.trim()));
    expect(clipped).toEqual([]);
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main a[href], main button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.width < 24 || r.height < 24); }).map((e) => `${e.tagName} ${e.textContent?.trim().slice(0, 20)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
    expect(small).toEqual([]);
    // 2) Escape: nothing is sent
    await open.click(); await expect(dialog).toBeVisible(); await page.keyboard.press("Escape"); await expect(dialog).toBeHidden();
    expect(sent).toBe(0);
    // 3) Confirm: exactly one SOS
    await open.click(); await page.getByTestId("sos-send").click();
    await expect.poll(() => sent).toBe(1);
    expect(native).toBe(0);
    expect(await page.locator("html").getAttribute("dir")).toBe(lang === "ar" ? "rtl" : "ltr");
  });
}
