// Kiorly Lab adapter: locale resources, permission catalogue, role grants and UI/API denominators, all read from the shipped source.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { LOCALES, flatten, readJson, heldSet } from "../lib.mjs";
const root = new URL("../../../", import.meta.url).pathname;
export const product = { id: "lab", name: { en: "Kiorly Lab", ar: "كيورلي لاب", fr: "Kiorly Lab", es: "Kiorly Lab" }, root, docs: join(root, "Docs/guides/lab") };

export function loadResources() {
  const res = {};
  for (const l of LOCALES) res[l] = flatten(readJson(join(root, `apps/web/src/locales/${l}.json`)));
  res.held = heldSet(readJson(join(root, "apps/web/src/locales/held-keys.json")));
  return res;
}
const nodeRequire = createRequire(import.meta.url);
export function loadRbac() {
  const ts = nodeRequire("typescript");
  const src = readFileSync(join(root, "apps/api/src/auth/rbac.ts"), "utf8").replace(/^import .*$/m, "type StaffRole = string;");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} }; new Function("module", "exports", "require", js)(m, m.exports, nodeRequire);
  return { permissions: [...m.exports.PERMISSIONS], roles: Object.fromEntries(Object.entries(m.exports.ROLE_PERMISSIONS).map(([r, p]) => [r, [...p]])) };
}
export function loadFlagsAndCapabilities() {
  const flags = new Set(); const caps = new Set();
  const walk = (d) => {};
  const api = readJson(join(root, "Docs/guides/lab/matrix/api-actions.generated.json"));
  for (const r of api) { if (r.flag) flags.add(r.flag); if (r.entitlement) caps.add(r.entitlement); }
  return { flags, caps };
}
export const surfaceSource = (rel) => readFileSync(join(root, rel), "utf8");
export function denominators() {
  return {
    ui: readJson(join(product.docs, "matrix/ui-actions.generated.json")),
    api: readJson(join(product.docs, "matrix/api-actions.generated.json")),
    routes: readJson(join(product.docs, "matrix/routes.generated.json")),
  };
}
export const sourceVersion = () => { try { return readFileSync(join(root, ".git"), "utf8"), null; } catch { return null; } };
