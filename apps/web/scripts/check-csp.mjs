// Fails the build when a built document (index.html) breaks the checkout script-integrity rules (scripts/csp.mjs, Kiorly Pay threat 5).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cspProblems } from "./csp.mjs";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
const html = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) { if (f !== "assets") walk(p); } else if (f.endsWith(".html")) html.push(p); } };
walk(dist);
let bad = 0;
for (const f of html) { const probs = cspProblems(readFileSync(f, "utf8")); for (const p of probs) { console.error(`[csp] ${path.relative(dist, f)}: ${p}`); bad++; } }
if (!html.length) { console.error("[csp] no built HTML in dist"); process.exit(1); }
if (bad) process.exit(1);
console.log(`[csp] ${html.length} document(s) checked: strict script-src with hashed inline scripts, no third-party script without SRI`);
