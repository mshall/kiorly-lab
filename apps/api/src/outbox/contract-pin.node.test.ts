import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONTRACTS_VERSION } from "@kiorly/contracts";
import { CONTRACT_EVENT_TYPES, LOCAL_EVENT_TYPES } from "./outbox.service";

/**
 * G-P1-01 / G-P1-02 / G-P1-03 for the Lab:
 *  - the installed @kiorly/contracts is the vendored pin (no stale node_modules, no lag hidden behind a lock file);
 *  - every event the Lab registers as producer in the contracts index has an emit site here (no contract-only Lab event), and every contract event the Lab emits
 *    names the Lab as producer (or among `producers` for shared ones);
 *  - the one local type (LabFacilityRecordUpdated) is not on the wire: it is the signed control-plane REST call, documented as such.
 */
const root = join(__dirname, "..", "..");
const contracts = join(root, "node_modules", "@kiorly", "contracts");
const req = (p: string) => JSON.parse(readFileSync(require.resolve(`@kiorly/contracts/${p}`), "utf8"));
const index = req("events/index.json") as { events: { type: string; producer: string; producers?: string[] }[] };
const srcFiles = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "generated" ? [] : srcFiles(p)) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : []; });
const source = srcFiles(join(root, "src")).map((f) => readFileSync(f, "utf8")).join("\n");

describe("contracts pin and Lab producer metadata (G-P1-01/02/03)", () => {
  it("the installed contracts equal the vendored pin in package.json", () => {
    const pin = /kiorly-contracts-(\d+\.\d+\.\d+)\.tgz/.exec(readFileSync(join(root, "package.json"), "utf8"))?.[1];
    assert.ok(pin, "package.json pins a vendored tarball");
    assert.equal(CONTRACTS_VERSION, pin);
    assert.equal(req("package.json").version, pin);
    void contracts;
  });

  it("every event the index lists with the Lab as a producer is emitted by the Lab, through the outbox, at a real site", () => {
    // ResultReviewed (v2-draft, Clinic first producer) appeared in the index with contracts 1.88.0; the Lab does not emit it yet (separate unit)
    const NOT_YET_EMITTED = new Set(["ResultReviewed"]);
    const labs = index.events.filter((e) => !NOT_YET_EMITTED.has(e.type)).filter((e) => e.producer === "kiorly-lab" || e.producers?.includes("kiorly-lab")).map((e) => e.type);
    assert.ok(labs.length >= 10, labs.join(","));
    for (const t of labs) {
      assert.ok((CONTRACT_EVENT_TYPES as readonly string[]).includes(t), `${t} is registered for kiorly-lab but not emitted (CONTRACT_EVENT_TYPES)`);
      // a literal `type: "X"` at the enqueue, or a named constant holding "X" that an enqueue uses as its type
      const constant = new RegExp(`export const (\\w+) = "${t}";`).exec(source)?.[1];
      assert.ok(new RegExp(`type: "${t}"`).test(source) || (constant && new RegExp(`type: ${constant}\\b`).test(source)), `${t} has an enqueue site in src`);
    }
  });

  it("every contract event the Lab emits names the Lab as producer in the index", () => {
    for (const t of CONTRACT_EVENT_TYPES) {
      const e = index.events.find((x) => x.type === t);
      assert.ok(e, `${t} is in the contracts index`);
      assert.ok(e.producer === "kiorly-lab" || e.producers?.includes("kiorly-lab"), `${t}: producer metadata lists kiorly-lab`);
    }
  });

  it("local types are not wire events (documented: the facility record is a signed REST call)", () => {
    for (const t of LOCAL_EVENT_TYPES) assert.equal(index.events.find((x) => x.type === t), undefined, `${t} must stay off the event index`);
  });
});
