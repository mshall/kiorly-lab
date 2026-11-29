import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Public /verify page (ADR-064, ADR-080) on a private stack, SYNTHETIC data only. Real API, real PDFs, real browser.
 * States: valid, superseded, revoked, unknown, typed code, document check (match and mismatch, file never uploaded), English and Arabic RTL, light and dark,
 * 360 and 1280 px, axe serious and critical = 0, no horizontal overflow.
 */
const API = `${process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3295"}/api/v1`;
const slug = `vf${Date.now().toString(36)}`;
const H = (t: string) => ({ authorization: `Bearer ${t}` });
const post = async (r: APIRequestContext, path: string, token: string | null, data: unknown = {}) => { const res = await r.post(`${API}${path}`, { data, headers: token ? H(token) : {} }); expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy(); return res.json(); };

interface Rep { id: string; ref: string; code: string; pdf: Buffer }
const tok: Record<string, string> = {};
let valid: Rep, superseded: Rep, revoked: Rep;

async function report(request: APIRequestContext, name: string, phone: string): Promise<Rep & { orderId: string }> {
  const o = await post(request, "/orders", tok.rec, { patient: { fullName: name, dateOfBirth: "1990-05-10", phone, sex: "F" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED", "PATIENT_LINK_OTP"] });
  for (const [a, who] of [["collect", "rec"], ["receive", "tech"], ["process", "tech"]] as const) await post(request, `/specimens/${o.specimens[0].id}/${a}`, tok[who], { scannedBarcode: o.specimens[0].barcode });
  const item = (await (await request.get(`${API}/orders/${o.id}`, { headers: H(tok.tech) })).json()).items[0];
  const test = await (await request.get(`${API}/catalogue/tests/${item.testId}`, { headers: H(tok.tech) })).json();
  const e = await post(request, "/results", tok.tech, { orderItemId: item.id, analyteId: test.analytes[0].analyteId, instrumentId: tok.bench, value: 90 });
  await post(request, `/results/${e.id}/second-entry`, tok.tech2, { value: 90 });
  await post(request, `/results/${e.id}/tech-validate`, tok.tech, {});
  await post(request, `/orders/${o.id}/medical-validate`, tok.sig);
  const r = await post(request, `/orders/${o.id}/reports`, tok.sig);
  const pdf = Buffer.from(await (await request.get(`${API}/reports/${r.id}/pdf`, { headers: H(tok.rec) })).body());
  return { id: r.id, ref: r.verification.ref, code: r.verification.shortCode, pdf, orderId: o.id };
}

test.beforeAll(async ({ request }) => {
  const onb = await post(request, "/onboarding/tenants", null, { name: "Verify E2E Lab", slug, labName: "Verify Main", labCode: "VF", ownerName: "Owner", ownerEmail: `owner@${slug}.test`, edition: "PRO", loadStarterCatalogue: true });
  tok.owner = onb.token;
  for (const [email, name, role, lic] of [["tech", "Tech One", "TECHNOLOGIST", undefined], ["tech2", "Tech Two", "TECHNOLOGIST", undefined], ["sig", "Dr Signatory", "AUTHORIZED_SIGNATORY", "VF-LIC-1"], ["rec", "Reception", "RECEPTION", undefined]] as const) {
    await post(request, "/staff", tok.owner, { email: `${email}@${slug}.test`, displayName: name, role, ...(lic ? { signatoryLicenceNo: lic } : {}) });
    tok[email] = (await post(request, "/auth/dev-login", null, { orgSlug: slug, email: `${email}@${slug}.test` })).token;
  }
  const bench = await post(request, "/instruments", tok.owner, { name: "Bench", kind: "MANUAL_BENCH" });
  tok.bench = bench.id;
  for (const m of (await (await request.get(`${API}/qc/materials`, { headers: H(tok.tech) })).json()) as any[]) if (m.analyte.code === "GLU") await post(request, "/qc/runs", tok.tech, { instrumentId: bench.id, materialId: m.id, value: Number(m.targetMean) });
  valid = await report(request, "Verify Valid Synthetic", "+201000007701");
  // superseded: release the first version, correct the result, sign version 2
  const s = await report(request, "Verify Superseded Synthetic", "+201000007702");
  await post(request, `/reports/${s.id}/release`, tok.rec, { channels: ["PRINTED"] });
  const res = ((await (await request.get(`${API}/orders/${s.orderId}/results`, { headers: H(tok.tech) })).json()) as any[])[0];
  const cor = await post(request, `/results/${res.id}/correct`, tok.tech, { value: 95, reason: "transcription error in entry" });
  await post(request, `/results/${cor.id}/second-entry`, tok.tech2, { value: 95 });
  await post(request, `/results/${cor.id}/tech-validate`, tok.tech, {});
  await post(request, `/results/${cor.id}/medical-validate`, tok.sig);
  await post(request, `/orders/${s.orderId}/reports`, tok.sig);
  superseded = s;
  // revoked: one signatory in this lab, so the revoke is immediate (and flagged as an exception)
  revoked = await report(request, "Verify Revoked Synthetic", "+201000007703");
  const rv = await post(request, `/reports/${revoked.id}/revoke`, tok.sig, { reason: "attached to the wrong patient record", reasonCode: "WRONG_PATIENT" });
  expect(rv.status).toBe("REVOKED");
});

const axe = async (page: Page, name: string) => {
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${name}: ${v.id} (${v.nodes.length})`), JSON.stringify(bad.map((v) => ({ id: v.id, n: v.nodes.slice(0, 2).map((x) => x.html) })))).toEqual([]);
};
/** Offenders (element, right edge) wider than the viewport; empty = no horizontal scroll. */
const overflowing = (page: Page) => page.evaluate(() => { const w = document.documentElement.clientWidth; return document.documentElement.scrollWidth <= w + 1 ? [] : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > w + 0.5).slice(0, 4).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)} right=${Math.round(e.getBoundingClientRect().right)} vw=${w}`); });
const prefs = async (page: Page, lang: "en" | "ar", theme: "light" | "dark") => page.addInitScript(([l, th]) => { try { localStorage.setItem("kiorly.lang", l!); localStorage.setItem("kx-theme", th!); } catch { /* ignore */ } }, [lang, theme]);
const status = (page: Page) => page.getByRole("status").first();

test.describe("states", () => {
  test("valid: green status, lab, version, assurance, honest note; no patient data on the page", async ({ page }) => {
    await prefs(page, "en", "light"); await page.goto(`/verify/${valid.ref}`);
    await expect(status(page)).toContainText(/genuine|valid/i);
    await expect(page.getByText("Verify Main", { exact: false }).or(page.getByText("Verify E2E Lab"))).toBeVisible();
    await expect(page.getByText(/not a legal signature|legal/i).first()).toBeVisible();
    expect(await page.content()).not.toContain("Synthetic");
    await axe(page, "valid"); expect(await overflowing(page)).toEqual([]);
  });

  test("superseded: says a newer version exists and names it", async ({ page }) => {
    await prefs(page, "en", "light"); await page.goto(`/verify/${superseded.ref}`);
    await expect(status(page)).toContainText(/newer|superseded|replaced/i);
    await expect(status(page)).toContainText("2");
    await axe(page, "superseded");
  });

  test("revoked: shows withdrawn, hides the document check, never shows the internal reason", async ({ page }) => {
    await prefs(page, "en", "light"); await page.goto(`/verify/${revoked.ref}`);
    await expect(status(page)).toContainText(/revoked|withdrawn|must not be relied/i);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    expect(await page.content()).not.toContain("wrong patient record");
    await axe(page, "revoked");
  });

  test("unknown and malformed references show the same neutral message; the legacy id route also answers", async ({ page }) => {
    await prefs(page, "en", "light");
    await page.goto(`/verify/${"a".repeat(24)}`); await expect(page.getByText("No report matches this reference.")).toBeVisible(); const a = await page.locator("body").innerText();
    await page.goto(`/verify/not-a-code`); await expect(page.getByText("No report matches this reference.")).toBeVisible(); const b = await page.locator("body").innerText();
    expect(a).toBe(b);
    await axe(page, "unknown");
  });
});

test.describe("typed code and document check", () => {
  test("typing the printed code (lower case, spaces) leads to the same answer", async ({ page }) => {
    await prefs(page, "en", "light"); await page.goto("/verify");
    await page.locator("#vcode").fill(valid.code.toLowerCase().replace(/-/g, " "));
    await page.getByRole("button", { name: /check|verify/i }).click();
    await expect(page).toHaveURL(/\/verify\/.+/);
    await expect(status(page)).toContainText(/genuine|valid/i);
    await axe(page, "typed");
  });

  test("document check: the exact PDF matches; a changed PDF does not; the file is hashed in the browser and never uploaded", async ({ page }) => {
    await prefs(page, "en", "light");
    const uploads: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST") uploads.push(r.postData() ?? ""); });
    await page.goto(`/verify/${valid.ref}`);
    const input = page.locator('input[type="file"]');
    await input.setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: valid.pdf });
    await expect(page.getByRole("status").filter({ hasText: "identical to the signed report" }).first()).toBeVisible();
    const forged = Buffer.from(valid.pdf); forged[forged.length - 20] = forged[forged.length - 20]! ^ 0xff;
    await input.setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: forged });
    await expect(page.getByRole("alert").filter({ hasText: "NOT identical" }).first()).toBeVisible();
    expect(uploads.every((b) => b.length < 200 && !b.includes("%PDF")), "only a 64-hex hash is posted").toBe(true);
    await axe(page, "doc-check");
  });
});

for (const lang of ["en", "ar"] as const) for (const theme of ["light", "dark"] as const) for (const w of [360, 1280]) {
  test(`layout ${lang} ${theme} ${w}px: every state, axe clean, no horizontal scroll, direction correct`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 }); await prefs(page, lang, theme);
    for (const [name, ref] of [["valid", valid.ref], ["superseded", superseded.ref], ["revoked", revoked.ref]] as const) {
      await page.goto(`/verify/${ref}`); await expect(status(page)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dir)).toBe(lang === "ar" ? "rtl" : "ltr");
      expect(await overflowing(page), `${name} overflow`).toEqual([]);
      await axe(page, `${name}-${lang}-${theme}-${w}`);
    }
    await page.goto("/verify"); await expect(page.locator("#vcode")).toBeVisible(); await axe(page, `entry-${lang}-${theme}-${w}`);
  });
}
