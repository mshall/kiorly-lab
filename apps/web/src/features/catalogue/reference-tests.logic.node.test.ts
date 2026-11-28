import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { adoptBody, emptyReason, type RefStatus } from "./reference-tests.logic";

const st = (o: Partial<RefStatus> = {}): RefStatus => ({ kind: "LAB_LOINC", configured: true, empty: true, name: "x", licenceCode: null, snapshotSeq: 0, attributionText: "", loincNotice: "n", loincVersion: null, asOf: null, itemCount: 0, lastSyncAt: null, lastAttemptAt: null, lastStatus: "OK", lastError: null, ...o });

describe("reference tests (pure)", () => {
  it("says why the list is empty", () => {
    assert.equal(emptyReason(st()), "licensing"); assert.equal(emptyReason(st({ configured: false, lastStatus: "NEVER" })), "notConfigured"); assert.equal(emptyReason(st({ lastStatus: "FAILED" })), "failed"); assert.equal(emptyReason(st({ empty: false })), null);
  });
  it("the adopt request carries the lab's own code, price and specimen and numbers as numbers", () => {
    assert.deepEqual(adoptBody({ code: " tst-a ", nameEn: "N", nameAr: "", specimenType: "Serum", section: "CHEMISTRY", price: "42.5", tatMinutes: "120", unit: "mg/dL", fastingRequired: true }),
      { code: "tst-a", nameEn: "N", nameAr: undefined, specimenType: "Serum", section: "CHEMISTRY", price: 42.5, tatMinutes: 120, unit: "mg/dL", fastingRequired: true });
    assert.deepEqual(adoptBody({ code: "A", nameEn: "", nameAr: "", specimenType: "S", section: "GENERAL", price: "0", tatMinutes: "", unit: "", fastingRequired: false }), { code: "A", nameEn: undefined, nameAr: undefined, specimenType: "S", section: "GENERAL", price: 0 });
  });
});
