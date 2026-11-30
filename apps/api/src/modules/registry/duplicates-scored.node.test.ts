import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { legacyReasons, scorePair, scoredDuplicateClusters, type ScoredRow } from "./duplicates-scored";

const p = (id: string, fullName: string, d: string | null, phone: string | null, nid: string | null = null, sex: string | null = null, ref: string | null = null): ScoredRow => ({ id, fullName, dateOfBirth: d ? new Date(d) : null, phone, nationalIdHash: nid, sex, kiorexPassportRef: ref });

describe("scored duplicate detection (engine matcher)", () => {
  it("an equal national-id hash is a certain match; two different hashes are never proposed", () => {
    const eq = scorePair(p("a", "X Y Z", null, null, "h1"), p("b", "Totally Other", null, null, "h1"))!;
    assert.equal(eq.outcome, "VERIFIED_EXISTING"); assert.equal(eq.score, 1); assert.deepEqual(legacyReasons(eq), ["NATIONAL_ID"]);
    assert.equal(scorePair(p("a", "Amira Samy Hassan", "1990-05-10", "01000000111", "h1"), p("b", "Amira Samy Hassan", "1990-05-10", "01000000111", "h2")), null);
  });
  it("same name and date of birth with a different phone is proposed, with explainable reasons and a score", () => {
    const r = scorePair(p("a", "Omar Dup", "1970-01-01", "+201111111111"), p("b", "omar  dup", "1970-01-01", "+201222222222", null, "M"))!;
    assert.equal(r.outcome, "POSSIBLE_MATCH"); assert.ok(r.score >= 0.6 && r.score < 1);
    assert.ok(r.reasons.some((x) => x.attribute === "name" && x.result === "agree")); assert.ok(r.reasons.some((x) => x.attribute === "mobile" && x.result === "disagree"));
    assert.deepEqual(legacyReasons(r), ["NAME_DOB"]);
    assert.equal(JSON.stringify(r).includes("Omar"), false, "no values in the reasons");
  });
  it("Arabic spelling variants of the same person are proposed", () => {
    assert.ok(scorePair(p("a", "أحمد حسن علي", "1985-02-02", "01012345678"), p("b", "احمد حسن علي", "1985-02-02", "01012345678")));
  });
  it("household members and twins sharing a phone are NOT proposed", () => {
    assert.equal(scorePair(p("a", "Fatma Hassan Ibrahim", "1980-01-01", "01055550001"), p("b", "Youssef Karim Ibrahim", "2016-01-01", "01055550001")), null);
    assert.equal(scorePair(p("a", "Omar Tarek Mansour", "2015-03-03", "01055550004", null, "M"), p("b", "Amr Tarek Mansour", "2015-03-03", "01055550004", null, "M")), null);
  });
  it("clusters transitively, strongest first, with pairs", () => {
    const rows = [p("a", "Mona Adel Samy", "1990-01-01", "01000000001"), p("b", "Mona Adel Samy", "1990-01-01", "01000000002"), p("c", "Different Person", null, null, "n1"), p("d", "Other Name", null, null, "n1"), p("e", "Lone Wolf", "1970-05-05", "01099999999")];
    const c = scoredDuplicateClusters(rows);
    assert.equal(c.length, 2); assert.equal(c[0]!.score, 1); assert.deepEqual(c[0]!.members.map((m) => m.id).sort(), ["c", "d"]);
    assert.deepEqual(c[1]!.members.map((m) => m.id).sort(), ["a", "b"]); assert.equal(c[1]!.pairs.length, 1);
  });
});
