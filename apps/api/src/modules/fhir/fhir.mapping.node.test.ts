import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SYS, bundle, capabilityStatement, diagnosticReportToFhir, observationStatus, observationToFhir, operationOutcome, patientToFhir, reportStatus, serviceRequestStatus, serviceRequestToFhir, specimenStatus, specimenToFhir, type ObservationRow } from "./fhir.mapping";

const obs = (o: Partial<ObservationRow> = {}): ObservationRow => ({
  id: "r1", status: "RELEASED", valueNumeric: "91.50000", valueText: null, unit: "mg/dL", flag: "HIGH", refLow: "70", refHigh: "100", releasedAt: new Date("2026-11-20T10:00:00Z"), supersedesResultId: null,
  specimenId: "s1", orderItemId: "oi1", specimen: { collectedAt: new Date("2026-11-20T08:00:00Z"), order: { patientId: "p1" } }, analyte: { code: "GLU", nameEn: "Glucose", loincCode: "2345-7" }, ...o,
});

describe("FHIR mapping (pure)", () => {
  it("Patient: no national id, merged patients point to the survivor, no nulls", () => {
    const p = patientToFhir({ id: "p1", mrn: "M-1", fullName: "Test Person", dateOfBirth: new Date("1990-05-10"), sex: "F", phone: "+201000000111", email: null, address: "1 Synthetic St", city: "Cairo", active: true, mergedIntoId: null, updatedAt: new Date("2026-11-01") });
    assert.equal(p.gender, "female"); assert.equal(p.birthDate, "1990-05-10"); assert.equal(p.active, true);
    assert.deepEqual(p.identifier, [{ system: SYS.mrn, value: "M-1" }]);
    assert.ok(!JSON.stringify(p).includes("null") && !JSON.stringify(p).includes("nationalId"));
    const m = patientToFhir({ id: "p2", mrn: null, fullName: "X", dateOfBirth: null, sex: "UNKNOWN", phone: null, email: null, address: null, city: null, active: true, mergedIntoId: "p1", updatedAt: new Date() });
    assert.equal(m.active, false); assert.deepEqual(m.link, [{ other: { reference: "Patient/p1" }, type: "replaced-by" }]); assert.equal(m.gender, "unknown");
  });
  it("Specimen status: rejected is unsatisfactory, disposed unavailable, in-process available", () => {
    assert.deepEqual(["REJECTED", "DISPOSED", "PENDING_COLLECTION", "RECEIVED", "PROCESSING", "STORED"].map(specimenStatus), ["unsatisfactory", "unavailable", "unavailable", "available", "available", "available"]);
    const s = specimenToFhir({ id: "s1", accessionNumber: "LAB-0001", specimenType: "Serum", status: "RECEIVED", collectedAt: null, createdAt: new Date(), order: { patientId: "p1" }, parentSpecimenId: "s0" });
    assert.equal(s.collection, undefined); assert.deepEqual(s.parent, [{ reference: "Specimen/s0" }]);
  });
  it("ServiceRequest status and coding: LOINC only when the test has one, the lab's own code always", () => {
    assert.deepEqual([["CANCELLED", "RELEASED"], ["PENDING", "CANCELLED"], ["PENDING", "DRAFT"], ["PENDING", "AWAITING_COLLECTION"], ["IN_PROGRESS", "IN_LAB"], ["RELEASED", "RELEASED"]].map(([i, o]) => serviceRequestStatus(i!, o!)), ["revoked", "revoked", "draft", "active", "active", "completed"]);
    const r = serviceRequestToFhir({ id: "oi1", status: "PENDING", specimenId: null, createdAt: new Date(), test: { code: "GLU", nameEn: "Glucose", loincCode: null }, order: { id: "o1", patientId: "p1", status: "IN_LAB", priority: "STAT", orderNumber: "ORD-2026-000001", createdAt: new Date("2026-11-20"), referringDoctorName: "Dr Synthetic", clinicalInfo: null } });
    assert.equal(r.priority, "stat"); assert.equal(r.intent, "order"); assert.deepEqual((r.code as any).coding, [{ system: SYS.localTest, code: "GLU" }]); assert.equal(r.specimen, undefined);
  });
  it("Observation: only released results are exported; superseded or in-error ones become entered-in-error WITHOUT a value; a replacement is corrected", () => {
    assert.equal(observationStatus(obs()), "final");
    assert.equal(observationStatus(obs({ supersedesResultId: "r0" })), "corrected");
    for (const status of ["ENTERED", "TECH_VALIDATED", "MEDICAL_VALIDATED", "REJECTED"]) assert.equal(observationToFhir(obs({ status, releasedAt: null })), null, status);
    assert.equal(observationToFhir(obs({ status: "MEDICAL_VALIDATED", releasedAt: new Date() })), null, "validated but not released: never");
    for (const status of ["CORRECTED", "ENTERED_IN_ERROR"]) { const o = observationToFhir(obs({ status }))!; assert.equal(o.status, "entered-in-error"); assert.equal(o.valueQuantity, undefined); assert.equal(o.referenceRange, undefined); assert.equal(o.interpretation, undefined); }
    assert.equal(observationToFhir(obs({ status: "ENTERED_IN_ERROR", releasedAt: null })), null, "never released: not exported even as an error");
  });
  it("Observation content: quantity without a UCUM claim, flag to interpretation, range from the snapshot, text results as strings", () => {
    const o = observationToFhir(obs())!;
    assert.deepEqual(o.valueQuantity, { value: 91.5, unit: "mg/dL" });
    assert.deepEqual((o.interpretation as any)[0].coding[0], { system: SYS.interpretation, code: "H", display: "High" });
    assert.deepEqual(o.referenceRange, [{ low: { value: 70, unit: "mg/dL" }, high: { value: 100, unit: "mg/dL" } }]);
    assert.deepEqual((o.code as any).coding[0], { system: SYS.loinc, code: "2345-7" });
    const t = observationToFhir(obs({ valueNumeric: null, valueText: "Positive", unit: null, refLow: null, refHigh: null, flag: "ABNORMAL" }))!;
    assert.equal(t.valueString, "Positive"); assert.equal(t.valueQuantity, undefined); assert.equal(t.referenceRange, undefined);
    assert.equal((observationToFhir(obs({ flag: "CRITICAL_HIGH" }))!.interpretation as any)[0].coding[0].code, "HH");
    assert.ok(!JSON.stringify(o).includes("null"));
    const half = observationToFhir(obs({ refLow: null }))!; assert.deepEqual((half.referenceRange as any)[0], { high: { value: 100, unit: "mg/dL" } });
  });
  it("DiagnosticReport status: revoked or superseded is entered-in-error, version above 1 and current is corrected, and an error report lists no results", () => {
    assert.equal(reportStatus({ version: 1, verification: null }, 1), "final");
    assert.equal(reportStatus({ version: 2, verification: null }, 2), "corrected");
    assert.equal(reportStatus({ version: 1, verification: null }, 2), "entered-in-error");
    assert.equal(reportStatus({ version: 1, verification: { revokedAt: new Date() } }, 1), "entered-in-error");
    const base = { id: "rv1", version: 1, signedAt: new Date("2026-11-20T11:00:00Z"), orderId: "o1", order: { patientId: "p1", orderNumber: "ORD-1" }, releasedResults: [{ id: "r1", status: "RELEASED", specimenId: "s1" }, { id: "r2", status: "CORRECTED", specimenId: "s1" }], verification: null };
    const d = diagnosticReportToFhir(base, 1);
    assert.deepEqual(d.result, [{ reference: "Observation/r1" }]); assert.deepEqual(d.specimen, [{ reference: "Specimen/s1" }]);
    assert.equal(diagnosticReportToFhir({ ...base, verification: { revokedAt: new Date() } }, 1).result, undefined);
  });
  it("Bundle, OperationOutcome and the capability statement carry the honest claims", () => {
    const b = bundle([{ resourceType: "Patient", id: "p1" }], { self: "/x?_page=1", next: "/x?_page=2" });
    assert.equal(b.type, "searchset"); assert.deepEqual((b.link as any[]).map((l) => l.relation), ["self", "next"]);
    assert.equal(operationOutcome("error", "not-found", "x").resourceType, "OperationOutcome");
    const c = capabilityStatement("https://lab.example/api/v1/fhir");
    assert.match(String(c.description), /not certified/); assert.equal(c.fhirVersion, "4.0.1");
    assert.ok(!JSON.stringify(c).match(/"code":"(create|update|delete)"/), "no write interaction");
  });
});
