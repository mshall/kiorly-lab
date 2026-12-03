import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** G-P1-06 (Lab part): every mapped failure path points at a test that exists, so the pointer list cannot rot silently. */
const root = join(__dirname, "..", "..", "..");
const doc = JSON.parse(readFileSync(join(__dirname, "..", "test", "failure-paths.lab.json"), "utf8")) as { rows: Record<string, { file: string; title: string }[]> };
const F4 = ["F4-identity-custody", "F4-sample-exception", "F4-qc-block", "F4-critical", "F4-two-person", "F4-correction", "F4-revoke", "F4-consent-vault", "F4-fhir", "F4-payment-release", "F4-nurse"];

describe("Lab failure-path pointers (G-P1-06)", () => {
  it("every F4 failure path of the user-flow registry has at least two Lab test pointers", () => {
    for (const id of F4) assert.ok((doc.rows[id]?.length ?? 0) >= 2, id);
  });
  it("every pointer names a real test (title prefix of an it() in that file)", () => {
    for (const [id, ps] of Object.entries(doc.rows)) for (const p of ps) {
      const titles = [...readFileSync(join(root, p.file), "utf8").matchAll(/\bit\(\s*"([^"]*)"/g)].map((m) => m[1]!);
      assert.ok(p.title.length >= 10 && titles.some((t) => t.startsWith(p.title)), `${id}: ${p.file} has no test starting "${p.title}"`);
    }
  });
});
