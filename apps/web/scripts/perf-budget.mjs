/**
 * Performance budget for the Lab web (UX pass, 3 Dec 2026). Builds into a temporary directory and fails when a budget is exceeded (gzip level 9):
 *  - the entry (every JS and CSS file index.html loads before the app runs) <= 215 KiB;
 *  - each language chunk <= 65 KiB (only the active one loads before the first render);
 *  - each journey page chunk <= 12 KiB (lazy routes).
 * Lighthouse is not a dependency of this repository; these are the bytes it would weigh. Run: npm run perf:budget -w web
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const BUDGET = { entryKiB: 215, languageKiB: 65, pageKiB: 12 };
const PAGES = ["AccessioningPage", "WorklistPage", "ValidationPage", "CriticalPage", "ReleasePage", "RevocationsPage", "DevicesPage", "BillingPage", "FinancePage", "InventoryPage", "ProcurementPage", "ReportsPage", "PublicReportPage", "SupplierOrderPage", "DoctorPortalPage"];
const out = mkdtempSync(join(tmpdir(), "kx-lab-web-budget-"));
try {
  execFileSync("npx", ["vite", "build", "--outDir", out, "--emptyOutDir", "--logLevel", "error"], { stdio: "inherit" });
  const assets = join(out, "assets");
  const gz = (f) => gzipSync(readFileSync(join(assets, f)), { level: 9 }).length / 1024;
  const files = readdirSync(assets);
  const entry = [...readFileSync(join(out, "index.html"), "utf8").matchAll(/assets\/([^"]+\.(?:js|css))/g)].map((m) => m[1]);
  const problems = [];
  const entryKiB = entry.reduce((a, f) => a + gz(f), 0);
  console.log(`entry ${entryKiB.toFixed(1)} KiB gzip (budget ${BUDGET.entryKiB})`);
  if (entryKiB > BUDGET.entryKiB) problems.push(`entry ${entryKiB.toFixed(1)} KiB > ${BUDGET.entryKiB}`);
  for (const lang of ["en", "ar"]) {
    const f = files.find((x) => x.startsWith(`${lang}-`) && x.endsWith(".js"));
    if (!f) { problems.push(`language ${lang} is not its own chunk`); continue; }
    if (entry.includes(f)) problems.push(`language ${lang} is in the entry`);
    console.log(`language ${lang} ${gz(f).toFixed(1)} KiB gzip (budget ${BUDGET.languageKiB})`);
    if (gz(f) > BUDGET.languageKiB) problems.push(`language ${lang} ${gz(f).toFixed(1)} KiB > ${BUDGET.languageKiB}`);
  }
  for (const p of PAGES) {
    const f = files.find((x) => x.startsWith(`${p}-`) && x.endsWith(".js"));
    if (!f) continue; // statically bundled or absent: covered by the entry budget
    if (gz(f) > BUDGET.pageKiB) problems.push(`${p} ${gz(f).toFixed(1)} KiB > ${BUDGET.pageKiB}`);
  }
  if (problems.length) { console.error(`performance budget exceeded:\n- ${problems.join("\n- ")}`); process.exit(1); }
  console.log("performance budget: OK");
} finally {
  rmSync(out, { recursive: true, force: true });
}
