import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * G01 S08 prohibitions (R027 "approved clinical policies only", R028 "do not invent clinical thresholds"). STATIC guard over the shipped API source.
 *
 * What it enforces: a clinical limit (critical low/high, reference interval, delta limit, acknowledgement window, turnaround target) never appears as a numeric literal
 * in application code. Limits are data: they come from the catalogue/rule tables, and the only places that carry literal values are the SYNTHETIC demo data files below,
 * each of which says so in its header. Adding a literal anywhere else, or removing the SYNTHETIC marker from an allowed file, fails this test.
 * The runtime side (an approved rule version is required when LAB_SAFETY_RULE_APPROVAL is on) is covered by test/safety-rules.e2e.test.ts.
 */
const ROOT = join(__dirname, "..");
/** Synthetic data files that carry literal limits. Starter data says so in its header; seed data runs only through entrypoints guarded by assertDemoSeedAllowed (fails closed in production). */
const STARTER = "modules/admin/starter-catalogue.ts";
const SEED_ENTRYPOINTS = ["seed/seed.ts", "seed/seed-demo.ts", "seed/seed-lis.ts", "seed/seed-mobile.ts"];
const SEED_DATA_ONLY = ["seed/lis-catalogue.ts", "seed/lis-seed-catalogue.ts", "seed/lis-seed-backoffice.ts", "seed/lis-seed-operations.ts"];
const ALLOWED_DATA_FILES = new Set([STARTER, ...SEED_ENTRYPOINTS, ...SEED_DATA_ONLY]);
/**
 * RECORDED FINDING, not an approval: the advisory AI-assist hints (disabled by default, hints only, never block or change a result) carry two plausibility
 * heuristics as literals (a 50 % delta and a 20x upper-reference multiple). A clinical owner must approve or replace them; until then the count is pinned so it cannot grow.
 */
const KNOWN_FINDINGS: Record<string, number> = { "modules/ai-assist/ai-assist.logic.ts": 1 };
const SKIP_DIRS = new Set(["generated", "node_modules"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(e)) walk(p, out); } else if (p.endsWith(".ts") && !/\.(node\.)?test\.ts$/.test(p)) out.push(p);
  }
  return out;
}
const files = walk(ROOT).map((p) => ({ rel: relative(ROOT, p).split("\\").join("/"), text: readFileSync(p, "utf8") }));

/** identifier = number, comparisons of a result value with a number, and `critical: { low: 7 ... }` style literals. */
const LIMIT_ASSIGN = /\b(criticalLow|criticalHigh|refLow|refHigh|maxDeltaPercent|maxDeltaAbsolute|ackWithinMinutes|tatMinutes|deltaWindowDays)\s*[:=]\s*-?\d/;
const VALUE_COMPARE = /\b(value|valueNumeric|numeric|resultValue)\s*(<=|>=|<|>)\s*-?\d/;
const CRITICAL_LITERAL = /\bcritical\s*:\s*\{[^}]*\b(low|high)\s*:\s*-?\d/;

describe("G01 S08 clinical threshold guard (static)", () => {
  it("scans the real source tree (sanity: the scan sees the code it must guard)", () => {
    assert.ok(files.length > 200, `only ${files.length} files scanned`);
    assert.ok(files.some((f) => f.rel === "common/clinical-flags.ts"));
    assert.ok(ALLOWED_DATA_FILES.has("modules/admin/starter-catalogue.ts"));
  });

  const literalLines = (rel: string): string[] => {
    const f = files.find((x) => x.rel === rel)!;
    const out: string[] = [];
    f.text.split("\n").forEach((line, i) => { if (!/^\s*(\/\/|\*|\/\*)/.test(line) && (LIMIT_ASSIGN.test(line) || VALUE_COMPARE.test(line) || CRITICAL_LITERAL.test(line))) out.push(`${rel}:${i + 1}`); });
    return out;
  };

  it("R028: no clinical limit is a numeric literal in application code; literals live only in the synthetic data files, and the one recorded finding cannot grow", () => {
    const hits: string[] = [];
    const counts: Record<string, number> = {};
    for (const f of files) {
      if (ALLOWED_DATA_FILES.has(f.rel)) continue;
      const h = literalLines(f.rel);
      if (!h.length) continue;
      if (KNOWN_FINDINGS[f.rel] !== undefined) counts[f.rel] = h.length; else hits.push(...h);
    }
    assert.deepEqual(hits, [], `a clinical limit appears as a literal outside the synthetic data files:\n${hits.join("\n")}`);
    assert.deepEqual(counts, KNOWN_FINDINGS, "the recorded finding changed: shrink it (and update the pin) or get a clinical owner to approve the new value");
  });

  it("R028: starter data declares itself synthetic (not clinical guidance); seed data runs only through entrypoints that refuse production", () => {
    const starter = files.find((x) => x.rel === STARTER)!;
    assert.match(starter.text.split("\n").slice(0, 6).join("\n"), /SYNTHETIC[\s\S]*NOT clinical guidance/);
    for (const rel of SEED_ENTRYPOINTS) assert.match(files.find((x) => x.rel === rel)!.text, /assertDemoSeedAllowed\(/, `${rel} must call assertDemoSeedAllowed`);
    for (const rel of SEED_DATA_ONLY) {
      const base = rel.replace(/^seed\//, "./").replace(/\.ts$/, "");
      const importers = files.filter((f) => f.rel !== rel && f.text.includes(`"${base}"`) || f.text.includes(`"../seed/${rel.replace(/^seed\//, "").replace(/\.ts$/, "")}"`)).map((f) => f.rel);
      assert.ok(importers.every((r) => r.startsWith("seed/")), `${rel} is imported outside seed/: ${importers.join(", ")}`);
    }
  });

  it("R028: the guard detects what it is meant to detect (red check on three bad lines)", () => {
    assert.ok(LIMIT_ASSIGN.test("const criticalLow = 7;"));
    assert.ok(VALUE_COMPARE.test("if (value < 3.5) flag = 'LOW';"));
    assert.ok(CRITICAL_LITERAL.test("{ code: 'K', critical: { low: 2.5, high: 6.5 } }"));
    assert.ok(!LIMIT_ASSIGN.test("criticalLow: rule.criticalLow"));
  });

  it("R027: result classification takes its limits as parameters (rule rows), never from constants", () => {
    const f = files.find((x) => x.rel === "common/clinical-flags.ts")!;
    assert.match(f.text, /critical\?\.criticalLow/, "classification reads the rule row");
    assert.ok(!/\b(const|let)\s+\w*(LOW|HIGH|LIMIT|CUTOFF)\w*\s*=\s*-?\d/i.test(f.text), "no numeric limit constant in the classifier");
  });
});
