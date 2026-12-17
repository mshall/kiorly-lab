#!/usr/bin/env node
// KFB guides: route/sidebar/permission denominator for Kiorly Lab, read from App.tsx (routes) and AppShell.tsx (NAV_GROUPS, permission per sidebar entry).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const root = new URL("../../", import.meta.url).pathname;
const app = readFileSync(join(root, "apps/web/src/app/App.tsx"), "utf8");
const shell = readFileSync(join(root, "apps/web/src/components/AppShell.tsx"), "utf8");
const lazy = {};
for (const m of app.matchAll(/const (\w+) = lazy\(\(\) => import\("@\/([^"]+)"\)\.then\(\(m\) => \(\{ default: m\.(\w+) \}\)\)\)/g)) lazy[m[1]] = { file: `apps/web/src/${m[2]}.tsx`, export: m[3] };
const routes = [];
for (const m of app.matchAll(/<Route (?:index|path="([^"]*)")[^>]*element=\{(?:<Private>)?<(\w+)/g)) routes.push({ path: "/" + (m[1] ?? ""), component: m[2], file: lazy[m[2]]?.file ?? null });
const nav = [];
for (const g of shell.matchAll(/\{ key: "(\w+)", items: \[([\s\S]*?)\] \}/g)) for (const i of g[2].matchAll(/\{ to: "([^"]+)", key: "(\w+)", icon: \w+, perm: "([\w.]+)"(?:, flag: "(\w+)")?/g)) nav.push({ group: g[1], to: i[1], key: i[2], perm: i[3], moduleSwitch: i[4] ?? null });
const phleb = /can\("collection\.perform"\)[\s\S]{0,200}to="\/phleb"/.test(shell) ? { to: "/phleb", key: "phleb", perm: "collection.perform", group: "mobile" } : null;
if (phleb) nav.push(phleb);
const out = routes.map((r) => ({ ...r, nav: nav.find((n) => n.to === r.path) ?? null, public: !routes.length || !nav.find((n) => n.to === r.path) && /Public|Verify|Login|Forgot|Reset|Callback|Onboarding|Supplier|Portal/.test(r.component) }));
mkdirSync(join(root, "Docs/guides/lab/matrix"), { recursive: true });
writeFileSync(join(root, "Docs/guides/lab/matrix/routes.generated.json"), JSON.stringify({ routes: out, nav }, null, 1).replace(/kior[e]x/gi, "legacy-brand"));
console.log("routes", out.length, "sidebar entries", nav.length);
