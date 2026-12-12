import AxeBuilder from "@axe-core/playwright";
import { signKiorlyRequest } from "@kiorly/contracts";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/** Shared pieces of the Lab programme browser specs. SYNTHETIC data only; every lab is created fresh in the private database. */
export const API = `${process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3296"}/api/v1`;
const H = (t: string) => ({ authorization: `Bearer ${t}` });
export const post = async (r: APIRequestContext, path: string, token: string | null, data: unknown = {}, expectOk = true) => { const res = await r.post(`${API}${path}`, { data, headers: token ? H(token) : {} }); if (expectOk) expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy(); return res.ok() ? res.json().catch(() => ({})) : res.json().catch(() => ({})); };
export const put = async (r: APIRequestContext, path: string, token: string, data: unknown) => { const res = await r.put(`${API}${path}`, { data, headers: H(token) }); expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy(); return res.json(); };
export const get = async (r: APIRequestContext, path: string, token: string) => { const res = await r.get(`${API}${path}`, { headers: H(token) }); expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy(); return res.json(); };

export interface Lab { slug: string; name: string; labId: string; tok: Record<string, string>; ids: Record<string, string>; client?: { key: string; secret: string } }
const ROLES: [string, string, string | undefined][] = [["rec", "RECEPTION", undefined], ["tech", "TECHNOLOGIST", undefined], ["tech2", "TECHNOLOGIST", undefined], ["sig", "AUTHORIZED_SIGNATORY", "LX-LIC-1"], ["sig2", "AUTHORIZED_SIGNATORY", "LX-LIC-2"], ["fin", "FINANCE", undefined], ["dir", "LAB_DIRECTOR", "LX-LIC-3"]];
let n = 0;
export async function seedLab(request: APIRequestContext, tag: string, edition = "PRO"): Promise<Lab> {
  const slug = `${tag}${Date.now().toString(36)}${n++}`;
  const name = `Lx ${tag} Lab`;
  const onb = await post(request, "/onboarding/tenants", null, { name, slug, labName: `${name} Main`, labCode: "LX", ownerName: "Owner", ownerEmail: `owner@${slug}.test`, edition, loadStarterCatalogue: true });
  const lab: Lab = { slug, name, labId: onb.labs?.[0]?.id ?? onb.lab?.id, tok: { owner: onb.token }, ids: {} };
  if (!lab.labId) lab.labId = (await get(request, "/auth/me", onb.token)).labs[0].id;
  lab.ids.owner = (await get(request, "/auth/me", onb.token)).user.id;
  for (const [key, role, lic] of ROLES) {
    const s = await post(request, "/staff", lab.tok.owner!, { email: `${key}@${slug}.test`, displayName: `${key.toUpperCase()} ${tag}`, role, ...(lic ? { signatoryLicenceNo: lic } : {}) });
    lab.ids[key] = s.id;
    lab.tok[key] = (await post(request, "/auth/dev-login", null, { orgSlug: slug, email: `${key}@${slug}.test` })).token;
  }
  await put(request, "/settings", lab.tok.owner!, { integrationMode: "INTEGRATED" });
  lab.client = await post(request, "/integration-clients", lab.tok.owner!, { source: "KIOREX_BOOKING" });
  return lab;
}

/** A signed Kiorly platform call (the only way a facility is verified); returns the raw response. */
export async function platformRaw(request: APIRequestContext, lab: Lab, path: string, body: unknown) {
  const raw = JSON.stringify(body);
  const signed = signKiorlyRequest({ clientKey: lab.client!.key, clientSecret: lab.client!.secret, method: "POST", path: `/api/v1${path}`, body: raw });
  const headers: Record<string, string> = { ...signed.headers, "content-type": "application/json" };
  delete headers["X-Kiorly-Client-Secret"];
  return request.post(`${API}${path}`, { headers, data: raw });
}
export async function platform(request: APIRequestContext, lab: Lab, path: string, body: unknown) {
  const res = await platformRaw(request, lab, path, body);
  expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  return res.json();
}

const FUTURE = () => new Date(Date.now() + 400 * 86_400_000).toISOString();
export const facilityEvidence = () => ({ licenceAuthority: "Ministry of Health (synthetic)", licenceNo: "MOH-SYN-001", licenceExpiresAt: FUTURE(), directorName: "Dr Director Synthetic", directorLicenceNo: "DIR-001", licenceEvidenceRef: `sha256:${"a".repeat(64)}` });
/** Evidence, submit, and two different platform reviewers approve: the real route, not a database shortcut. */
export async function verifyFacility(request: APIRequestContext, lab: Lab) {
  await put(request, "/facility", lab.tok.owner!, facilityEvidence());
  await post(request, "/facility/submit", lab.tok.owner!, {});
  await platform(request, lab, "/integration/v1/facility/decision", { action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-2", note: "synthetic review" });
}

export const prefs = async (page: Page, lang: "en" | "ar", theme: "light" | "dark") => page.addInitScript(([l, th]) => { try { localStorage.setItem("kiorly.lang", l!); localStorage.setItem("kx-theme", th!); } catch { /* ignore */ } }, [lang, theme]);
/** Signs the browser in as a staff member (the app keeps its token in localStorage). */
export const signIn = async (page: Page, token: string) => page.addInitScript((t) => { try { localStorage.setItem("kiorly.lab.token", t); } catch { /* ignore */ } }, token);
export async function open(page: Page, token: string, path: string, lang: "en" | "ar" = "en", theme: "light" | "dark" = "light") {
  await prefs(page, lang, theme); await signIn(page, token); await page.goto(path);
  await expect(page.locator("#main")).toBeVisible();
}
export async function axe(page: Page, name: string) {
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${name}: ${v.id} (${v.nodes.length})`), JSON.stringify(bad.map((v) => ({ id: v.id, n: v.nodes.slice(0, 2).map((x) => x.html.slice(0, 200)) })))).toEqual([]);
}
/** Offenders wider than the viewport; empty = no horizontal scroll. */
export const overflowing = (page: Page) => page.evaluate(() => { const w = document.documentElement.clientWidth; return document.documentElement.scrollWidth <= w + 1 ? [] : [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > w + 0.5).slice(0, 4).map((e) => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 60)}`); });
/** Layout matrix for one page: EN and AR (RTL), light and dark, 360 and 1280 px. `ready` waits for the page's own content. */
export async function layoutMatrix(page: Page, token: string, path: string, ready: (page: Page) => Promise<void>, name: string) {
  for (const lang of ["en", "ar"] as const) for (const theme of ["light", "dark"] as const) for (const w of [360, 1280]) {
    await page.setViewportSize({ width: w, height: 900 });
    await prefs(page, lang, theme); await signIn(page, token); await page.goto(path);
    await expect(page.locator("#main")).toBeVisible(); await ready(page);
    expect(await page.evaluate(() => document.documentElement.dir)).toBe(lang === "ar" ? "rtl" : "ltr");
    expect(await overflowing(page), `${name} ${lang} ${theme} ${w} overflow`).toEqual([]);
    await axe(page, `${name}-${lang}-${theme}-${w}`);
  }
}

// ---------------------------------------------------------------- clinical helpers (API only, to prepare screens' data)
export async function bench(request: APIRequestContext, lab: Lab, code = "GLU"): Promise<string> {
  const b = await post(request, "/instruments", lab.tok.owner!, { name: "Bench", kind: "MANUAL_BENCH" });
  for (const m of (await get(request, "/qc/materials", lab.tok.tech!)) as any[]) if (m.analyte.code === code) await post(request, "/qc/runs", lab.tok.tech!, { instrumentId: b.id, materialId: m.id, value: Number(m.targetMean) });
  return b.id;
}
export async function newOrder(request: APIRequestContext, lab: Lab, name: string, phone: string, codes: string[] = ["GLU"], collect = true) {
  const o = await post(request, "/orders", lab.tok.rec!, { patient: { fullName: name, dateOfBirth: "1990-05-10", phone, sex: "F" }, testCodes: codes, identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED", "PATIENT_LINK_OTP"] });
  if (collect) for (const s of o.specimens) await post(request, `/specimens/${s.id}/collect`, lab.tok.rec!, { scannedBarcode: s.barcode });
  return o;
}
/** Enters a result (second entry, technical validation); `signAndRelease` also validates medically, signs and releases on the given channels. */
export async function resultFor(request: APIRequestContext, lab: Lab, orderId: string, benchId: string, value: number, opts: { signAndRelease?: string[]; process?: boolean } = {}) {
  if (opts.process) { const o = await get(request, `/orders/${orderId}`, lab.tok.tech!); for (const s of o.specimens) { for (const a of ["receive", "process"]) { const r = await post(request, `/specimens/${s.id}/${a}`, lab.tok.tech!, { scannedBarcode: s.barcode }, false); void r; } } }
  const item = (await get(request, `/orders/${orderId}`, lab.tok.tech!)).items[0];
  const test = await get(request, `/catalogue/tests/${item.testId}`, lab.tok.tech!);
  const e = await post(request, "/results", lab.tok.tech!, { orderItemId: item.id, analyteId: test.analytes[0].analyteId, instrumentId: benchId, value });
  if (!opts.signAndRelease) return { resultId: e.id as string };
  await post(request, `/results/${e.id}/second-entry`, lab.tok.tech2!, { value });
  await post(request, `/results/${e.id}/tech-validate`, lab.tok.tech!, {});
  await post(request, `/orders/${orderId}/medical-validate`, lab.tok.sig!);
  const r = await post(request, `/orders/${orderId}/reports`, lab.tok.sig!);
  await post(request, `/reports/${r.id}/release`, lab.tok.rec!, { channels: opts.signAndRelease });
  return { resultId: e.id as string, reportId: r.id as string };
}
export const futureIso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
