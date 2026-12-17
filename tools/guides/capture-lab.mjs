#!/usr/bin/env node
// KFB guides: capture real screenshots of the running Kiorly Lab web (private local stack, repo demo seed, dev sign-in without passwords) with numbered-callout metadata.
//   LAB_WEB=http://127.0.0.1:5194 LAB_ORG=demo-lab PLAYWRIGHT=<path to a playwright install> node tools/guides/capture-lab.mjs
// Callouts are located by the shipped label text of each locale (resolved from apps/web/src/locales), so a missing or renamed control is reported, never drawn.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { flatten } from "./lib.mjs";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const WEB = process.env.LAB_WEB ?? "http://127.0.0.1:5194", ORG = process.env.LAB_ORG ?? "demo-lab";
const res = Object.fromEntries(["en", "ar"].map((l) => [l, flatten(JSON.parse(readFileSync(join(root, `apps/web/src/locales/${l}.json`), "utf8")))]));
const out = join(root, "Docs/guides/lab/screens"); const report = [];
const SHOTS = [
  { id: "order-intake-reception", guideId: "lab.reception.order-intake", login: "reception", path: "/orders/new", keys: [["orders.findPatient", "s3"], ["orders.tests", "s6"], ["orders.source", "s7"], ["orders.priority", "s8"], ["orders.consent", "s9"], ["orders.create", "s10"]] },
  { id: "collection-in-lab-collector", guideId: "lab.collector.collection-in-lab", login: "phleb", path: "/accessioning", keys: [["spec.scanOpen", "s2"], ["spec.open", "s3"]] },
  { id: "worklist-result-entry-technician", guideId: "lab.technician.worklist-result-entry", login: "tech", path: "/worklist", keys: [["work.instrument", "s2"], ["work.section", "s3"], ["ux.worklist.enter", "s4"], ["work.value", "s5"], ["work.enter", "s6"], ["work.techValidate", "s8"]] },
  { id: "authorize-sign-approver", guideId: "lab.approver.authorize-sign", login: "signatory", path: "/release", keys: [["release.readyToSign", "s2"], ["order.sign", "s3"]] },
  { id: "release-report-approver", guideId: "lab.approver.release-report", login: "signatory", path: "/release", keys: [["release.signedNotReleased", "s2"], ["order.release", "s3"]] },
];
async function find(page, text) {
  const t = text.replace(/\{\{\w+\}\}/g, "").trim(); if (!t) return null;
  const tries = [() => page.getByRole("button", { name: t, exact: true }), () => page.getByLabel(t, { exact: true }), () => page.getByRole("link", { name: t, exact: true }), () => page.getByRole("tab", { name: t, exact: true }), () => page.getByRole("heading", { name: t, exact: true }), () => page.getByText(t, { exact: true }), () => page.getByPlaceholder(t, { exact: true }), () => page.getByRole("tab", { name: new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }), () => page.getByRole("button", { name: new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })];
  for (const f of tries) { const l = f(); const n = await l.count(); for (let i = 0; i < n; i++) { const e = l.nth(i); if (await e.isVisible()) { const b = await e.boundingBox(); if (b) return b; } } }
  return null;
}
const browser = await chromium.launch();
for (const locale of ["en", "ar"]) {
  mkdirSync(join(out, locale), { recursive: true });
  for (const shot of SHOTS) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: locale === "ar" ? "ar-EG" : "en-US" }); const page = await ctx.newPage();
    try {
      const r = await fetch(`${WEB}/api/v1/auth/dev-login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orgSlug: ORG, email: `${shot.login}@${ORG}.test` }) }); if (!r.ok) throw new Error(`dev sign-in refused (${r.status})`);
      const token = (await r.json()).token;
      await page.addInitScript(([t, l]) => { try { localStorage.setItem("kiorly.lab.token", t); localStorage.setItem("kiorly.lang", l); } catch {} }, [token, locale]);
      await page.goto(`${WEB}${shot.path}`, { waitUntil: "networkidle" }); await page.waitForTimeout(1200);
      const dir = await page.evaluate(() => document.documentElement.dir); if ((locale === "ar") !== (dir === "rtl")) throw new Error(`language did not switch (dir=${dir})`);
      if (new URL(page.url()).pathname !== shot.path) throw new Error(`landed on ${new URL(page.url()).pathname}`);
      const meta = { id: shot.id, guideId: shot.guideId, locale, viewport: { width: 1440, height: 1000 }, source: "repo demo seed (synthetic) on a private local stack", callouts: [] }; let n = 0;
      for (const [key, step] of shot.keys) { const text = res[locale][key]; const box = text ? await find(page, text) : null; if (!box) { report.push({ id: shot.id, locale, callout: key, status: "NOT_FOUND_ON_SCREEN" }); continue; } meta.callouts.push({ n: ++n, labelKey: key, step, box: Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.round(v)])) }); }
      await page.screenshot({ path: join(out, locale, `${shot.id}.png`) });
      await page.evaluate((cs) => { for (const c of cs) { const b = document.createElement("div"); b.textContent = String(c.n); Object.assign(b.style, { position: "fixed", left: `${c.box.x - 6}px`, top: `${c.box.y - 10}px`, width: "22px", height: "22px", borderRadius: "11px", background: "#d9480f", color: "#fff", font: "700 13px/22px sans-serif", textAlign: "center", zIndex: 99999, boxShadow: "0 0 0 2px #fff" }); (document.querySelector("dialog[open]") ?? document.body).append(b); } }, meta.callouts);
      await page.screenshot({ path: join(out, locale, `${shot.id}.annotated.png`) });
      writeFileSync(join(out, locale, `${shot.id}.json`), JSON.stringify(meta, null, 1));
      report.push({ id: shot.id, locale, status: "CAPTURED", callouts: meta.callouts.length, of: shot.keys.length });
    } catch (e) { report.push({ id: shot.id, locale, status: "FAILED", reason: String(e.message).split("\n")[0] }); }
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(out, "capture-report.json"), JSON.stringify({ generated: new Date().toISOString().slice(0, 10), base: "private local stack", report }, null, 1));
console.log(JSON.stringify(report));
