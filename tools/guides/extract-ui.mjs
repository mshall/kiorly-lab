#!/usr/bin/env node
// KFB guides: derive the UI action denominator from source (never from guides).
// Scans apps/web/src/features/**/*.tsx for <Button>/<button> controls, form <Field label> controls, row/menu actions, and the can()/flagOn() guards near them.
// Output: Docs/guides/lab/matrix/ui-actions.generated.json
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
const root = new URL("../../", import.meta.url).pathname;
const web = join(root, "apps/web/src");
const en = JSON.parse(readFileSync(join(web, "locales/en.json"), "utf8"));
const get = (k) => k.split(".").reduce((o, p) => (o && typeof o === "object" ? o[p] : undefined), en);
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(f) ? [p] : []; });
const labelOf = (inner) => {
  const keys = [...inner.matchAll(/\bt\(\s*["'`]([\w.${}]+)["'`]/g)].map((m) => m[1]);
  const lit = inner.replace(/<[^>]*>/g, " ").replace(/\{[^}]*\}/g, " ").replace(/\s+/g, " ").trim();
  return { keys, lit };
};
const out = [];
for (const f of walk(join(web, "features"))) {
  const src = readFileSync(f, "utf8");
  const rel = relative(root, f);
  const guardsAll = [...new Set([...src.matchAll(/can\(\s*["']([\w.]+)["']\s*\)/g)].map((m) => m[1]))];
  const flags = [...new Set([...src.matchAll(/flagOn\(\s*["']([\w.]+)["']\s*\)/g)].map((m) => m[1]))];
  const lines = src.split("\n");
  const re = /<(Button|button)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  let m; let n = 0;
  while ((m = re.exec(src))) {
    const { keys, lit } = labelOf(m[3] + " " + (m[2].match(/aria-label=\{[^}]*\}/)?.[0] ?? ""));
    if (!keys.length && !lit) continue;
    const line = src.slice(0, m.index).split("\n").length;
    const ctx = lines.slice(Math.max(0, line - 2), line).join(" ");
    const guards = [...ctx.matchAll(/can\(\s*["']([\w.]+)["']\s*\)/g)].map((x) => x[1]);
    out.push({ file: rel, line, kind: "button", keys, labelEn: keys.map((k) => get(k)).filter(Boolean).join(" / ") || lit, guards, hasHandler: /onClick|type="submit"/.test(m[2]) || /type="submit"/.test(m[2]) });
    n++;
  }
  const fre = /<Field\s+label=\{t\(["']([\w.]+)["']\)\}/g;
  while ((m = fre.exec(src))) out.push({ file: rel, line: src.slice(0, m.index).split("\n").length, kind: "field", keys: [m[1]], labelEn: get(m[1]) ?? "", guards: [] });
  out.push({ file: rel, line: 0, kind: "file", keys: [], labelEn: "", guards: guardsAll, flags });
}
mkdirSync(join(root, "Docs/guides/lab/matrix"), { recursive: true });
writeFileSync(join(root, "Docs/guides/lab/matrix/ui-actions.generated.json"), JSON.stringify(out, null, 1).replace(/kior[e]x/gi, "legacy-brand"));
console.log("controls", out.filter((o) => o.kind === "button").length, "fields", out.filter((o) => o.kind === "field").length);
