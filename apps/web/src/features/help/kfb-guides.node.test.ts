import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { safeDeepLink } from "@kiorly/ui-components/guides";
import { buildGuides, guidesForRole, personasForRole, ROLE_PERSONAS, toGuideLocale } from "./kfb-guides";
// The model is unit tested in `@kiorly/ui-components`; these tests pin the Lab role map and the authored data (same files the build bundles).

const root = path.resolve(import.meta.dirname, "../../../../../Docs/guides/lab");
const raw: string[] = [];
for (const loc of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  for (const per of readdirSync(path.join(root, loc.name), { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(path.join(root, loc.name, per.name)).filter((n) => n.endsWith(".md"))) raw.push(readFileSync(path.join(root, loc.name, per.name, f), "utf8"));
  }
}
raw.push(readFileSync(path.join(root, "requests.md"), "utf8")); // not a guide: the parser must drop it
const guides = buildGuides(raw);
const PERSONAS = ["approver", "collector", "reception", "technician"];

describe("Lab KFB guides", () => {
  it("bundles guides in all four locales with safe deep links", () => {
    assert.ok(guides.length > 0, "bundled guide count must be > 0");
    assert.ok(guides.length >= 15, `got ${guides.length}`);
    for (const g of guides) {
      for (const l of ["ar", "en", "fr", "es"] as const) assert.ok(g.locales[l]?.steps.length, `${g.guideId} ${l}`);
      assert.ok(!g.deepLink || safeDeepLink(g.deepLink), g.guideId);
    }
  });
  it("the data module globs the guide folders with plain wildcards (no extglob)", () => {
    const src = readFileSync(path.join(import.meta.dirname, "kfb-guides-data.ts"), "utf8");
    assert.match(src, /Docs\/guides\/lab\/\*\/\*\/\*\.md/);
    assert.doesNotMatch(src, /!\(/);
  });
  it("maps every staff role to personas; admins see all, finance and unknown roles see none", () => {
    for (const r of ["OWNER", "LAB_DIRECTOR", "BRANCH_MANAGER", "SUPERVISOR"]) assert.equal(guidesForRole(guides, r).length, guides.length, r);
    assert.equal(guidesForRole(guides, "FINANCE").length, 0);
    assert.equal(guidesForRole(guides, "NOPE").length, 0);
    assert.equal(guidesForRole(guides, undefined).length, 0);
    for (const p of Object.values(ROLE_PERSONAS)) for (const x of p ?? []) assert.ok(PERSONAS.includes(x), x);
  });
  it("filters by persona", () => {
    const rec = guidesForRole(guides, "RECEPTION");
    assert.ok(rec.length > 0 && rec.length < guides.length);
    assert.ok(rec.every((g) => g.personas.includes("reception")));
    const phl = guidesForRole(guides, "PHLEBOTOMIST");
    assert.ok(phl.length > 0 && phl.every((g) => g.personas.includes("collector")));
    assert.ok(guidesForRole(guides, "AUTHORIZED_SIGNATORY").some((g) => g.personas.includes("approver")));
    assert.deepEqual(personasForRole("TECHNOLOGIST"), ["technician"]);
  });
  it("step conditions stay hidden: no appliesWhen label and no condition dictionary are passed, so raw permission codes never show", () => {
    const src = readFileSync(path.join(import.meta.dirname, "HelpPage.tsx"), "utf8");
    assert.doesNotMatch(src, /appliesWhen|conditions\s*:/);
  });
  it("maps the UI language to a guide locale", () => {
    assert.equal(toGuideLocale("ar-EG"), "ar");
    assert.equal(toGuideLocale("fr"), "fr");
    assert.equal(toGuideLocale("de"), "en");
  });
});
