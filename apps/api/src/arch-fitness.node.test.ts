import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { archFitness } from "@kiorly/engines/testkit";

/**
 * ADR-100 architecture fitness for this modular monolith, from the SAME rules every Kiorly repo runs (@kiorly/engines/testkit archFitness):
 *  P1 engines are imported only through "@kiorly/engines"; M1 a module reaches another module only through its public surface (index, *.module, *.service, *.port, *.types, *.contract);
 *  D1 no function body repeats a known engine function (token hash and structure hash against the fingerprints shipped in the package).
 * Known violations live in arch-baseline.json (a ratchet): a NEW one fails, a fixed one must be removed from the file, so the list only shrinks.
 * Regenerate after a deliberate cleanup: UPDATE_BASELINE=1 npm run test:unit -w api
 */
const root = resolve(__dirname, "..", "..", "..");
const file = join(__dirname, "..", "arch-baseline.json");
const baseline = JSON.parse(readFileSync(file, "utf8")) as { engineImports: string[]; modules: string[]; duplicates: string[] };

describe("architecture fitness (ADR-100)", () => {
  const r = archFitness.productFitness({ root, moduleRoots: ["apps/api/src/modules"], baseline });
  it("scans the real runtime sources", () => assert.ok(r.files > 100, `scanned ${r.files} files`));
  it("regenerates the baseline on request", { skip: !process.env.UPDATE_BASELINE }, () => writeFileSync(file, JSON.stringify({ engineImports: r.engineImports.found, modules: r.modules.found, duplicates: r.duplicates.found }, null, 1) + "\n"));
  it("P1: engines are imported only through the package index", { skip: !!process.env.UPDATE_BASELINE }, () => assert.deepEqual(r.engineImports.fresh, []));
  it("D1: no function repeats an engine function (import it from @kiorly/engines)", { skip: !!process.env.UPDATE_BASELINE }, () => { assert.deepEqual(r.duplicates.fresh, []); assert.deepEqual(r.duplicates.found, [], "the Lab holds no engine copies"); });
  it("M1: modules talk to each other only through public surfaces (no NEW deep import)", { skip: !!process.env.UPDATE_BASELINE }, () => assert.deepEqual(r.modules.fresh, []));
  it("the baselines only shrink: entries that no longer occur must be removed", { skip: !!process.env.UPDATE_BASELINE }, () => assert.deepEqual([r.engineImports.fixed, r.modules.fixed, r.duplicates.fixed], [[], [], []]));
});
