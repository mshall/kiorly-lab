/**
 * L-P1-13: pure mapping from Lab records to FHIR R4 resources. MAPPING ONLY: no resource is validated against a FHIR server or the HL7 validator, no profile
 * (national or IPS) is claimed, no conformance or certification is claimed. See Docs/FHIR_MAPPING.md for every field and every decision.
 * Nothing here reads a database; the service selects the rows and passes them in.
 */
export const FHIR_VERSION = "4.0.1";
export const SYS = {
  mrn: "urn:kiorly-lab:patient-mrn",
  accession: "urn:kiorly-lab:specimen-accession",
  orderNumber: "urn:kiorly-lab:order-number",
  localTest: "urn:kiorly-lab:test",
  localAnalyte: "urn:kiorly-lab:analyte",
  loinc: "http://loinc.org",
  observationCategory: "http://terminology.hl7.org/CodeSystem/observation-category",
  interpretation: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
  v2Table0074: "http://terminology.hl7.org/CodeSystem/v2-0074",
  snomed: "http://snomed.info/sct",
} as const;

export type FhirResource = { resourceType: string; id: string; [k: string]: unknown };
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : undefined);
const ref = (type: string, id: string) => ({ reference: `${type}/${id}` });
/** Drops undefined members so the JSON has no nulls (FHIR forbids null). */
const clean = <T extends Record<string, unknown>>(o: T): T => { for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null) delete o[k]; return o; };
const num = (v: unknown): number | undefined => { if (v === null || v === undefined) return undefined; const n = Number(v); return Number.isFinite(n) ? n : undefined; };

export interface PatientRow { id: string; mrn: string | null; fullName: string; dateOfBirth: Date | null; sex: "M" | "F" | "OTHER" | "UNKNOWN"; phone: string | null; email: string | null; address: string | null; city: string | null; active: boolean; mergedIntoId: string | null; updatedAt: Date }
export const GENDER: Record<PatientRow["sex"], string> = { M: "male", F: "female", OTHER: "other", UNKNOWN: "unknown" };

/** National id (hash or last four digits), notes, blood group, conditions and consent records are deliberately not exported. */
export function patientToFhir(p: PatientRow): FhirResource {
  return clean({
    resourceType: "Patient", id: p.id,
    meta: { lastUpdated: iso(p.updatedAt) },
    identifier: p.mrn ? [{ system: SYS.mrn, value: p.mrn }] : undefined,
    active: p.active && !p.mergedIntoId,
    name: [{ text: p.fullName }],
    telecom: [p.phone ? { system: "phone", value: p.phone } : undefined, p.email ? { system: "email", value: p.email } : undefined].filter(Boolean) as unknown[],
    gender: GENDER[p.sex],
    birthDate: p.dateOfBirth ? p.dateOfBirth.toISOString().slice(0, 10) : undefined,
    address: p.address || p.city ? [{ text: [p.address, p.city].filter(Boolean).join(", ") }] : undefined,
    link: p.mergedIntoId ? [{ other: ref("Patient", p.mergedIntoId), type: "replaced-by" }] : undefined,
  }) as FhirResource;
}

export interface SpecimenRow { id: string; accessionNumber: string; specimenType: string; status: string; collectedAt: Date | null; createdAt: Date; order: { patientId: string }; parentSpecimenId: string | null }
/** available | unavailable | unsatisfactory | entered-in-error (FHIR Specimen.status). */
export function specimenStatus(s: string): "available" | "unavailable" | "unsatisfactory" {
  if (s === "REJECTED") return "unsatisfactory";
  if (s === "DISPOSED" || s === "PENDING_COLLECTION") return "unavailable";
  return "available";
}
export function specimenToFhir(s: SpecimenRow): FhirResource {
  return clean({
    resourceType: "Specimen", id: s.id,
    identifier: [{ system: SYS.accession, value: s.accessionNumber }],
    accessionIdentifier: { system: SYS.accession, value: s.accessionNumber },
    status: specimenStatus(s.status),
    type: { text: s.specimenType },
    subject: ref("Patient", s.order.patientId),
    parent: s.parentSpecimenId ? [ref("Specimen", s.parentSpecimenId)] : undefined,
    collection: s.collectedAt ? { collectedDateTime: iso(s.collectedAt) } : undefined,
  }) as FhirResource;
}

export interface ServiceRequestRow { id: string; status: string; specimenId: string | null; createdAt: Date; test: { code: string; nameEn: string; loincCode: string | null }; order: { id: string; patientId: string; status: string; priority: string; orderNumber: string | null; createdAt: Date; referringDoctorName: string | null; clinicalInfo: string | null } }
export function serviceRequestStatus(item: string, order: string): "draft" | "active" | "completed" | "revoked" {
  if (item === "CANCELLED" || order === "CANCELLED") return "revoked";
  if (order === "DRAFT") return "draft";
  if (item === "RESULTED" || item === "VALIDATED" || item === "RELEASED") return "completed";
  return "active";
}
export const priorityOf = (p: string): "routine" | "urgent" | "stat" => (p === "STAT" ? "stat" : p === "URGENT" ? "urgent" : "routine");
export const codeOf = (loinc: string | null | undefined, localSystem: string, localCode: string, text: string) => ({ coding: [...(loinc ? [{ system: SYS.loinc, code: loinc }] : []), { system: localSystem, code: localCode }], text });
export function serviceRequestToFhir(r: ServiceRequestRow): FhirResource {
  return clean({
    resourceType: "ServiceRequest", id: r.id,
    identifier: r.order.orderNumber ? [{ system: SYS.orderNumber, value: r.order.orderNumber }] : undefined,
    status: serviceRequestStatus(r.status, r.order.status),
    intent: "order",
    category: [{ coding: [{ system: SYS.snomed, code: "108252007", display: "Laboratory procedure" }] }],
    priority: priorityOf(r.order.priority),
    code: codeOf(r.test.loincCode, SYS.localTest, r.test.code, r.test.nameEn),
    subject: ref("Patient", r.order.patientId),
    authoredOn: iso(r.order.createdAt),
    requester: r.order.referringDoctorName ? { display: r.order.referringDoctorName } : undefined,
    specimen: r.specimenId ? [ref("Specimen", r.specimenId)] : undefined,
    reasonCode: r.order.clinicalInfo ? [{ text: r.order.clinicalInfo }] : undefined,
  }) as FhirResource;
}

export interface ObservationRow {
  id: string; status: string; valueNumeric: unknown; valueText: string | null; unit: string | null; flag: string; refLow: unknown; refHigh: unknown; releasedAt: Date | null; supersedesResultId: string | null;
  specimenId: string; orderItemId: string; specimen: { collectedAt: Date | null; order: { patientId: string } }; analyte: { code: string; nameEn: string; loincCode: string | null };
}
const INTERPRETATION: Record<string, { code: string; display: string }> = {
  NORMAL: { code: "N", display: "Normal" }, LOW: { code: "L", display: "Low" }, HIGH: { code: "H", display: "High" },
  CRITICAL_LOW: { code: "LL", display: "Critical low" }, CRITICAL_HIGH: { code: "HH", display: "Critical high" }, ABNORMAL: { code: "A", display: "Abnormal" },
};
/** Only a result that was released is ever exported. RELEASED -> final (corrected when it replaces an earlier one); a released result later superseded or recorded in error -> entered-in-error with NO value. Anything not released: not exported. */
export function observationStatus(r: Pick<ObservationRow, "status" | "releasedAt" | "supersedesResultId">): "final" | "corrected" | "entered-in-error" | null {
  if (r.status === "RELEASED") return r.supersedesResultId ? "corrected" : "final";
  if ((r.status === "CORRECTED" || r.status === "ENTERED_IN_ERROR") && r.releasedAt) return "entered-in-error";
  return null;
}
export function observationToFhir(r: ObservationRow): FhirResource | null {
  const status = observationStatus(r);
  if (!status) return null;
  const withdrawn = status === "entered-in-error";
  const n = num(r.valueNumeric);
  const low = num(r.refLow), high = num(r.refHigh);
  return clean({
    resourceType: "Observation", id: r.id,
    status,
    category: [{ coding: [{ system: SYS.observationCategory, code: "laboratory", display: "Laboratory" }] }],
    code: codeOf(r.analyte.loincCode, SYS.localAnalyte, r.analyte.code, r.analyte.nameEn),
    subject: ref("Patient", r.specimen.order.patientId),
    specimen: ref("Specimen", r.specimenId),
    basedOn: [ref("ServiceRequest", r.orderItemId)],
    effectiveDateTime: iso(r.specimen.collectedAt),
    issued: iso(r.releasedAt),
    valueQuantity: !withdrawn && n !== undefined ? clean({ value: n, unit: r.unit ?? undefined }) : undefined,
    valueString: !withdrawn && n === undefined && r.valueText ? r.valueText : undefined,
    interpretation: !withdrawn && INTERPRETATION[r.flag] ? [{ coding: [{ system: SYS.interpretation, ...INTERPRETATION[r.flag] }] }] : undefined,
    referenceRange: !withdrawn && (low !== undefined || high !== undefined) ? [clean({ low: low !== undefined ? clean({ value: low, unit: r.unit ?? undefined }) : undefined, high: high !== undefined ? clean({ value: high, unit: r.unit ?? undefined }) : undefined })] : undefined,
  }) as FhirResource;
}

export interface ReportRow { id: string; version: number; signedAt: Date; orderId: string; order: { patientId: string; orderNumber: string | null }; releasedResults: { id: string; status: string; specimenId: string }[]; verification: { revokedAt: Date | null } | null }
/** `latestVersion` = the highest version number of the same order. final | corrected | entered-in-error (revoked, or superseded by a later version). */
export function reportStatus(r: Pick<ReportRow, "version" | "verification">, latestVersion: number): "final" | "corrected" | "entered-in-error" {
  if (r.verification?.revokedAt) return "entered-in-error";
  if (r.version < latestVersion) return "entered-in-error";
  return r.version > 1 ? "corrected" : "final";
}
export function diagnosticReportToFhir(r: ReportRow, latestVersion: number): FhirResource {
  const status = reportStatus(r, latestVersion);
  const results = r.releasedResults.filter((x) => x.status === "RELEASED");
  return clean({
    resourceType: "DiagnosticReport", id: r.id,
    identifier: r.order.orderNumber ? [{ system: SYS.orderNumber, value: `${r.order.orderNumber}/v${r.version}` }] : undefined,
    status,
    category: [{ coding: [{ system: SYS.v2Table0074, code: "LAB", display: "Laboratory" }] }],
    code: { text: "Laboratory report" },
    subject: ref("Patient", r.order.patientId),
    effectiveDateTime: iso(r.signedAt),
    issued: iso(r.signedAt),
    specimen: [...new Set(results.map((x) => x.specimenId))].map((id) => ref("Specimen", id)),
    result: status === "entered-in-error" ? undefined : results.map((x) => ref("Observation", x.id)),
  }) as FhirResource;
}

export function bundle(resources: FhirResource[], o: { self: string; next?: string; total?: number }): FhirResource {
  return { resourceType: "Bundle", id: "search", type: "searchset", ...(o.total !== undefined ? { total: o.total } : {}), link: [{ relation: "self", url: o.self }, ...(o.next ? [{ relation: "next", url: o.next }] : [])], entry: resources.map((r) => ({ fullUrl: `${r.resourceType}/${r.id}`, resource: r, search: { mode: "match" } })) };
}
export function operationOutcome(severity: "error" | "warning" | "information", code: string, diagnostics: string): FhirResource {
  return { resourceType: "OperationOutcome", id: "outcome", issue: [{ severity, code, diagnostics }] };
}
export function capabilityStatement(baseUrl: string): FhirResource {
  const search = (names: string[]) => names.map((name) => ({ name, type: name === "_count" || name === "_page" ? "number" : "reference" }));
  const r = (type: string, params: string[]) => ({ type, interaction: [{ code: "read" }, { code: "search-type" }], searchParam: search(params) });
  return {
    resourceType: "CapabilityStatement", id: "kiorly-lab-fhir-export", status: "draft", experimental: true, date: "2026-11-30", kind: "capability", fhirVersion: FHIR_VERSION, format: ["json"],
    description: "Read-only export mapping of Kiorly Lab records to FHIR R4. Mapping only: not validated against the HL7 validator, not conformance tested, not certified, no national profile claimed.",
    software: { name: "Kiorly Lab FHIR read-only export" }, implementation: { description: "Kiorly Lab", url: baseUrl },
    rest: [{ mode: "server", resource: [r("Patient", ["_count", "_page"]), r("ServiceRequest", ["patient", "_count", "_page"]), r("Specimen", ["patient", "_count", "_page"]), r("Observation", ["patient", "_count", "_page"]), r("DiagnosticReport", ["patient", "_count", "_page"])] }],
  };
}
