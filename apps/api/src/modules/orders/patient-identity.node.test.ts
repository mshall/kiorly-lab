import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BadRequestException } from "@nestjs/common";
import { demographicsConflict, nidApplies, phoneVariants, sameFullName, validateNationalIdOrThrow } from "./patient-identity";

describe("patient identity helpers (pure)", () => {
  it("sameFullName: two or more tokens, same script, every token equal after engine normalisation", () => {
    assert.equal(sameFullName("أحمد حسن علي", "احمد حسن علي"), true);
    assert.equal(sameFullName("Mohamed Ali Hassan", "Muhammad Ali Hasan"), true);
    assert.equal(sameFullName("Omar Tarek Mansour", "Amr Tarek Mansour"), false, "twins");
    assert.equal(sameFullName("Ahmed", "Ahmed"), false);
    assert.equal(sameFullName("أحمد حسن", "Ahmed Hassan"), false);
  });
  it("phoneVariants covers stored shapes (including the raw input) and rejects invalid numbers", () => {
    assert.ok(phoneVariants("01012345678").includes("+201012345678"));
    assert.ok(phoneVariants("+20 101 234 5678").includes("01012345678"));
    assert.deepEqual(phoneVariants("12345"), []);
  });
  it("validateNationalIdOrThrow decodes and throws a 400 NATIONAL_ID_INVALID", () => {
    const ok = validateNationalIdOrThrow("٢٨٥٠٣٠٢٠١٠٠١٢٣");
    assert.equal(ok.nid, "28503020100123"); assert.equal(ok.birthDate, "1985-03-02"); assert.equal(ok.sex, "F");
    for (const bad of ["", "1", "2850302010", "28503020100X23", "29801010099567"]) {
      try { validateNationalIdOrThrow(bad); assert.fail("must throw"); } catch (e) { assert.ok(e instanceof BadRequestException); assert.equal((e.getResponse() as { code: string }).code, "NATIONAL_ID_INVALID"); }
    }
  });
  it("nidApplies: only Egyptian or unstated nationality is format checked", () => {
    assert.equal(nidApplies(undefined), true); assert.equal(nidApplies("Egyptian"), true); assert.equal(nidApplies("مصري"), true); assert.equal(nidApplies("German"), false);
  });
  it("demographicsConflict: missing data never conflicts", () => {
    const p = { dateOfBirth: new Date("1998-01-01"), sex: "M" } as never;
    assert.equal(demographicsConflict(p, {}), false);
    assert.equal(demographicsConflict(p, { dateOfBirth: "1998-01-01", sex: "M" }), false);
    assert.equal(demographicsConflict(p, { dateOfBirth: "1999-01-01" }), true);
    assert.equal(demographicsConflict(p, { sex: "F" }), true);
    assert.equal(demographicsConflict({ dateOfBirth: null, sex: "UNKNOWN" } as never, { dateOfBirth: "1999-01-01", sex: "F" }), false);
  });
});
