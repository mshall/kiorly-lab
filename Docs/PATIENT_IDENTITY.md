# Patient identity (Kiorly Lab)

Uses `@kiorex/patient-identity` 0.1.0 (vendored: `vendor/kiorex-patient-identity-0.1.0.tgz`, dependency of `apps/api`). `PatientRef` stays the per-organisation registry; the shared engine decides who may be treated as the same person. Code: `apps/api/src/modules/orders/patient-identity.ts` and `patients.service.ts`.

## Reuse rule (never attach on phone or name alone)
`PatientsService.upsert` is the only place a `PatientRef` is created from an inbound order (walk-in, eRx / referral order, home collection) or from `POST /patients`. An existing record is reused only when:
1. `externalId` is equal, or
2. the national-id hash (the existing `hashNationalId`) is equal and date of birth / sex do not conflict, or
3. the phone is equal AND the full name agrees (two or more tokens, same script, every token equal after engine normalisation) with no date-of-birth / sex / national-id conflict.

Otherwise a new record is created and, if the phone matched someone else, the audit row `SHARED_PHONE_NEW_RECORD` is written (ids only). The earlier rule "same phone + same date of birth" is gone: twins and household members share both.

## Endpoint
`POST /api/v1/patients/identity/match` (permission `patients.read`, flag `lab.module`), body `{ name?, phone?, nationalId?, dateOfBirth?, sex?, mrn?, externalId?, nationality?, workflow? }`. Candidates come from organisation scoped queries (phone variants, national-id hash, MRN, external id, first-name prefix; at most 50; new index `PatientRef(orgId, fullName)`) and are ranked with `rankCandidates`. Response: `outcome` (`VERIFIED_EXISTING | POSSIBLE_MATCH | CONFLICT | NO_MATCH | INSUFFICIENT_INFO`), `candidates[]` with `reasons` (no values) and masked name, phone and national id, and the `completeness` of the query under the lab policy. Audit `patient.identity_match` (counts only).

## National ID
Egyptian National ID is validated with the EG adapter on `POST /patients` and on order intake with an inline patient (invalid: 400 `NATIONAL_ID_INVALID`; Arabic digits accepted and normalised). Stored as before (hash + last 4). A stated non-Egyptian `nationality` is not format checked (the field may hold another document). Format validation is not government verification.

## Migration
`apps/api/prisma/migrations/20270407090000_patient_identity_name_index`: `CREATE INDEX "PatientRef_orgId_fullName_idx"`. No data change.

## Web
The new-patient dialog (`features/patients/PatientsPage.tsx`) shows a debounced "Possible existing patients" panel (`components/PossibleExistingPatients.tsx`; strings under `pat.pe.*`, EN/AR, RTL, theme tokens). Error code text `errors.NATIONAL_ID_INVALID`.

## Gaps
- The accessioning / order screens that create a patient inline do not show the panel yet (only the patients page).
- `PatientRef.phone` is stored as typed, so lookups use phone variants; a backfill to E.164 would allow one indexed value.
- The duplicate-merge screen (`GET /patient-registry/duplicates`) is unchanged (no scoring).
- Thresholds are the engine's uncalibrated defaults.
