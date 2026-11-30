# FHIR R4 mapping (read-only export), L-P1-13

**Status: mapping only. Not validated with the HL7 FHIR validator, not conformance tested against any server or partner, not certified, no national or international profile (IPS, Egyptian, Saudi, other) is claimed.** A partner to test with is still open (D-L09). Until one exists this is the lab's own, documented mapping of its records to R4 (4.0.1) so a partner can start an integration. Code: `apps/api/src/modules/fhir` (mapping in `fhir.mapping.ts`, pure and unit tested).

## Switch, access, scope
- Off by default for every organisation: `GET/PUT /api/v1/fhir-export/settings` (`settings.manage` to change). Off answers a FHIR `OperationOutcome` with 403; turning it off deletes nothing.
- Staff bearer token like every other endpoint, permission `fhir.read` (OWNER and LAB_DIRECTOR hold it; grant it to others deliberately: the export carries patient identity).
- Every query is scoped to the caller's organisation, and to the caller's branches when restricted to some. Another organisation's id answers 404.
- Each search or read is audited (`fhir_export.search` / `fhir_export.read`: resource type, page and count; never a name or a value).
- Read-only: `GET /fhir/metadata`, `GET /fhir/{Type}?patient=&_count=&_page=`, `GET /fhir/{Type}/{id}`. No create, update, delete, history, `$operations`, `_include`, subscriptions or bulk export. `_count` is capped at 100.
- Content type `application/fhir+json`. Errors on the FHIR routes are `OperationOutcome`; authentication and permission failures keep the platform's standard JSON error.
- Not exported, ever: the national id (hash or last digits), clinical notes, blood group, conditions, consent records, free text of corrections or revocations, unreleased results.

## Resources and fields
Identifiers use the lab's own URN systems (`urn:kiorly-lab:...`); they identify records inside this lab, not a national registry.

| FHIR | From | Notes |
|---|---|---|
| Patient | `PatientRef` | `identifier` = MRN (`urn:kiorly-lab:patient-mrn`); `name.text` only (the lab stores one full name, no family/given split is invented); gender M/F/OTHER/UNKNOWN to male/female/other/unknown; birthDate; telecom phone and email; address text; a merged patient is `active: false` with `link: replaced-by` the survivor |
| ServiceRequest | one per `OrderItem` | `intent: order`; status: cancelled item or order is `revoked`, draft order `draft`, resulted/validated/released `completed`, otherwise `active`; priority routine/urgent/stat; `code` carries the LOINC coding when the test has one, always the lab's own test code (`urn:kiorly-lab:test`), and the name as text; `requester.display` is the referring doctor's name when recorded; `reasonCode.text` is the order's clinical information; `specimen` when assigned |
| Specimen | `Specimen` | `accessionIdentifier` = accession number; `type.text` = specimen type (no SNOMED mapping is invented); status: rejected `unsatisfactory`, disposed or not yet collected `unavailable`, otherwise `available`; `collection.collectedDateTime`; aliquots point to their `parent` |
| Observation | `Result`, **released only** | `category: laboratory`; `code` = LOINC when the analyte has one plus the lab's analyte code; numeric value as `valueQuantity` with `value` and `unit` exactly as stored, **without** a UCUM `system`/`code` (units are not validated against UCUM yet, so no UCUM claim is made); text and choice results as `valueString`; flag to `interpretation` (N, L, H, LL, HH, A); the reference interval snapshot used at release as `referenceRange`; `effectiveDateTime` = collection time; `issued` = release time; `basedOn` the ServiceRequest, `specimen` the Specimen |
| DiagnosticReport | `ReportVersion` | `category: LAB`; `issued` = signing time; `result` = the Observations released in that version; `specimen` = their specimens. The report document (PDF) is not embedded |

## Status rules (safety first)
- A result that is entered, validated but not released, or rejected is **not exported** (read answers 404, search omits it). Validation is not release.
- A released result later superseded by a correction, or recorded in error, is exported as `entered-in-error` **with no value, range or interpretation**, so a partner that already received it learns it was withdrawn without receiving the value again. Its replacement is `corrected`.
- DiagnosticReport: current version 1 is `final`; current version above 1 is `corrected`; a revoked report or a version superseded by a later one is `entered-in-error` and lists no results. `correctionReason` and revocation text never leave the lab.

## What this is not
- Not a FHIR server: no terminology service, no search parameters beyond `patient`, `_count`, `_page`, no `Bundle` transactions, no `Provenance`, no `Encounter`, `Practitioner`, `Organization`, `Device` or `Coverage` resources. Practitioners and the signing person are not exported (staff ids stay internal).
- Not tested with the HL7 validator, Inferno, Touchstone or any partner. Treat every field above as the lab's declared mapping, to be reviewed against the receiving system's profile.
- Open decisions are NH-LB-068 (version and partner, D-L09) and NH-LB-069 (UCUM and LOINC governance before a profile is claimed).

## Tests
`src/modules/fhir/fhir.mapping.node.test.ts` (pure mapping, status rules, no nulls, no UCUM claim) and `test/fhir.e2e.test.ts` (real database: off by default, permission, released-only, references resolve, paging, tenant isolation, revoked report, audit, switching off).
