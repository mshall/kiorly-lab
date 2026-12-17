#!/usr/bin/env node
// KFB guides: API action denominator for Kiorly Lab (NestJS). Every @Get/@Post/@Put/@Patch/@Delete handler with its @Perm, @RequiresFlag, @RequiresEntitlement, @Public.
// Output: Docs/guides/lab/matrix/api-actions.generated.json  (independent of any guide)
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
const root = new URL("../../", import.meta.url).pathname;
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.controller\.ts$/.test(f) ? [p] : []; });
const rows = [];
for (const f of walk(join(root, "apps/api/src"))) {
  const src = readFileSync(f, "utf8");
  const clsPrefix = src.match(/@Controller\(\s*(?:["']([^"']*)["'])?\s*\)/)?.[1] ?? "";
  const clsHead = src.slice(0, src.search(/export class /));
  const clsFlag = clsHead.match(/@RequiresFlag\(\s*["']([\w.]+)["']/)?.[1];
  const clsEnt = clsHead.match(/@RequiresEntitlement\(\s*["']([\w.]+)["']/)?.[1];
  const clsPerm = clsHead.match(/@Perm\(([^)]*)\)/)?.[1];
  // a handler = from the first @Verb in a run of decorators to the next "(" that opens the method signature
  const re = /((?:\s*@[A-Za-z]+\([^\n]*?\)(?:\s*\n)?)+)\s*(?:async\s+)?(\w+)\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    const deco = m[1];
    const v = deco.match(/@(Get|Post|Put|Patch|Delete)\(\s*(?:["']([^"']*)["'])?\s*\)/);
    if (!v) continue;
    const perms = [...(deco.match(/@Perm\(([^)]*)\)/)?.[1] ?? clsPerm ?? "").matchAll(/["']([\w.]+)["']/g)].map((x) => x[1]);
    rows.push({
      file: relative(root, f), method: v[1].toUpperCase(), path: "/" + [clsPrefix, v[2]].filter(Boolean).join("/").replace(/\/+/g, "/").replace(/^\//, ""),
      handler: m[2], perms, flag: deco.match(/@RequiresFlag\(\s*["']([\w.]+)["']/)?.[1] ?? clsFlag ?? null, entitlement: deco.match(/@RequiresEntitlement\(\s*["']([\w.]+)["']/)?.[1] ?? clsEnt ?? null,
      public: /@Public\(\)/.test(deco), summary: deco.match(/summary:\s*["']([^"']+)["']/)?.[1] ?? null,
    });
  }
}
mkdirSync(join(root, "Docs/guides/lab/matrix"), { recursive: true });
writeFileSync(join(root, "Docs/guides/lab/matrix/api-actions.generated.json"), JSON.stringify(rows, null, 1).replace(/kior[e]x/gi, "legacy-brand"));
console.log("api actions", rows.length, "public", rows.filter((r) => r.public).length, "without perm and not public", rows.filter((r) => !r.perms.length && !r.public).length);
