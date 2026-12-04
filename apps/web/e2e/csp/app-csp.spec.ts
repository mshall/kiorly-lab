import { expect, test, type Page } from "@playwright/test";

/** Kiorly Pay threat 5: the staff app (billing, point of sale and pay links live inside this one document) runs with a strict script policy. */
async function open(page: Page) {
  const violations: string[] = []; const scripts: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text()); });
  page.on("request", (r) => { if (r.resourceType() === "script") scripts.push(new URL(r.url()).origin); });
  await page.route("**/api/**", (r) => r.fulfill({ status: 401, json: { code: "UNAUTHENTICATED" } }));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  return { violations, scripts };
}

test("the built app runs with zero policy violations and loads scripts from this origin only; the boot script is allowed by hash", async ({ page, baseURL }) => {
  const { violations, scripts } = await open(page);
  expect(violations).toEqual([]);
  expect([...new Set(scripts)]).toEqual([new URL(baseURL!).origin]);
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toMatch(/script-src 'self' 'sha256-/); expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
});

test("an injected script from another origin, an unhashed inline script and an inline handler are blocked", async ({ page }) => {
  await open(page);
  const ran = await page.evaluate(async () => {
    (window as unknown as { kx: string[] }).kx = [];
    const ext = document.createElement("script"); ext.src = "https://cdn.evil.example/x.js"; document.head.append(ext);
    const inl = document.createElement("script"); inl.textContent = "window.kx.push('inline')"; document.head.append(inl);
    const div = document.createElement("div"); div.setAttribute("onclick", "window.kx.push('handler')"); document.body.append(div); div.click();
    await new Promise((r) => setTimeout(r, 300));
    return (window as unknown as { kx: string[] }).kx;
  });
  expect(ran).toEqual([]);
});
