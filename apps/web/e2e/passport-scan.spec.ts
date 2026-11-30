import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

/** Provider-side Kiorex Passport scan on the new-patient dialog (mock mode) and the inline match panel on the new-order page. Synthetic people only. */
const API = `${process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3200"}/api/v1`;
const slug = `pid${Date.now().toString(36)}`;

async function post(r: APIRequestContext, path: string, token: string | null, data: unknown) {
  const res = await r.post(`${API}${path}`, { data, headers: token ? { authorization: `Bearer ${token}` } : {} });
  expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  return res.json();
}
async function audit(page: Page, name: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${name}: ${v.id} (${v.nodes.length})`), JSON.stringify(bad.map((v) => ({ id: v.id, n: v.nodes.slice(0, 2).map((x) => x.html) })))).toEqual([]);
}

let rec = "";
test.beforeAll(async ({ request }) => {
  const onb = await post(request, "/onboarding/tenants", null, { name: "PID Lab", slug, labName: "PID Main Lab", labCode: "PID", ownerName: "PID Owner", ownerEmail: `owner@${slug}.test`, edition: "PRO" });
  await post(request, "/staff", onb.token, { email: `rec@${slug}.test`, displayName: "PID Reception", role: "RECEPTION" });
  rec = (await post(request, "/auth/dev-login", null, { orgSlug: slug, email: `rec@${slug}.test` })).token as string;
});

for (const [lang, theme] of [["en", "light"], ["ar", "light"], ["en", "dark"], ["ar", "dark"]] as const) {
  test(`passport scan: approve, review, register (${lang} ${theme}) + axe`, async ({ page }) => {
    await page.goto("/login");
    await page.evaluate(([t, l, th]) => { localStorage.setItem("kiorly.lab.token", t!); localStorage.setItem("kiorly.lang", l!); try { localStorage.setItem("kx-theme", th!); } catch { /* ignore */ } }, [rec, lang, theme]);
    await page.goto("/patients");
    await page.getByRole("button", { name: lang === "ar" ? /مريض جديد/ : /New patient/i }).first().click();
    await page.getByRole("button", { name: lang === "ar" ? "مسح جواز كيوريكس" : "Scan Kiorex Passport" }).click();
    const person = ["p1", "p2", "p3", "p4"][["en-light", "ar-light", "en-dark", "ar-dark"].indexOf(`${lang}-${theme}`)];
    await page.getByLabel(lang === "ar" ? "نص الرمز" : "Code text").fill(`kxhp1.mock.approve.${person}_${randomUUID().slice(0, 8)}`);
    await audit(page, `passport-panel-${lang}-${theme}`);
    await page.getByRole("button", { name: lang === "ar" ? "قراءة الرمز" : "Read code" }).click();
    await expect(page.getByText(lang === "ar" ? "في انتظار موافقة المريض" : "Waiting for the patient")).toBeVisible();
    await expect(page.getByText(lang === "ar" ? "ما شاركه المريض" : "Shared by the patient")).toBeVisible({ timeout: 30_000 });
    await audit(page, `passport-granted-${lang}-${theme}`);
    await page.getByRole("button", { name: lang === "ar" ? "تسجيل من الجواز" : "Register from passport" }).click();
    await expect(page.getByRole("status").filter({ hasText: lang === "ar" ? "تمت تعبئة البيانات" : "Details filled" })).toBeVisible();
    await page.getByRole("button", { name: lang === "ar" ? "حفظ" : "Save" }).click();
    await expect(page).toHaveURL(/\/patients\/[a-z0-9]+/, { timeout: 15_000 });
  });
}

test("passport scan: a malformed code is refused with a clear message", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(([t]) => { localStorage.setItem("kiorly.lab.token", t!); localStorage.setItem("kiorly.lang", "en"); }, [rec]);
  await page.goto("/patients");
  await page.getByRole("button", { name: /New patient/i }).first().click();
  await page.getByRole("button", { name: "Scan Kiorex Passport" }).click();
  await page.getByLabel("Code text").fill("not-a-passport-code");
  await page.getByRole("button", { name: "Read code" }).click();
  await expect(page.getByText("This is not a valid Kiorex Passport code.")).toBeVisible();
});

test("new order: an inline patient that already exists is shown in the match panel and can be used", async ({ page, request }) => {
  await post(request, "/patients", rec, { fullName: "Hana Ibrahim Soliman", phone: "+201066660001", dateOfBirth: "1992-04-04", sex: "F" });
  await page.goto("/login");
  await page.evaluate(([t]) => { localStorage.setItem("kiorly.lab.token", t!); localStorage.setItem("kiorly.lang", "en"); }, [rec]);
  await page.goto("/orders/new");
  await page.getByLabel("Full name").first().fill("Hana Ibrahim Soliman");
  await page.getByLabel("Phone").first().fill("01066660001");
  await expect(page.getByRole("region", { name: "Possible existing patients" })).toBeVisible({ timeout: 15_000 });
  await audit(page, "new-order-match");
  await page.getByRole("button", { name: "Open record" }).first().click();
  await expect(page.getByText("Hana Ibrahim Soliman")).toBeVisible();
});
