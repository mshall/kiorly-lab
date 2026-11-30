# Patient identity (Kiorly Lab)

Uses `@kiorex/patient-identity` 0.1.1 (vendored under `vendor/`, dependency of `apps/api`). `PatientRef` stays the per-organisation registry; the shared engine decides who may be treated as the same person. Code: `apps/api/src/modules/orders/patient-identity.ts` and `patients.service.ts`.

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

## Match panel on the order and intake screens
The inline-patient screens now show the same "Possible existing patients" panel as the patients page: the new-order page (`features/orders/NewOrderPage.tsx`, with "Open record" selecting the existing patient for the order) and the electronic-order accept form (`features/lx/IntakePage.tsx`). Nothing is attached automatically: staff pick the existing record or continue with a new one.

## Duplicates screen scored by the matcher
`GET /patient-registry/duplicates` (permission `patients.merge`) no longer groups on phone + date of birth. `modules/registry/duplicates-scored.ts` scores pairs with the shared matcher inside blocks (national-id hash, phone, date of birth): an equal national-id hash is certain (score 1), two different hashes are never proposed, and otherwise only `POSSIBLE_MATCH` or better is. A shared phone alone, twins and siblings are not proposed. Each cluster returns `score`, `outcome`, legacy `reasons` (NATIONAL_ID, PHONE_DOB, NAME_DOB, derived) and `pairs[]` with the engine's `reasons` (attribute and result only, no values). The screen shows the percentage and the per-attribute agree / differ marks. Merging stays a supervisor action and the merge endpoint still refuses two different national ids. Blocks larger than 400 records are skipped (they carry no signal).

## Kiorex Passport scan (provider side, 30 Nov 2026)
Code: `apps/api/src/modules/orders/kiorex-passport.client.ts` (adapter), `passport-scan.service.ts`; routes in `orders.controller.ts`; web `components/PassportScanPanel.tsx`, `lib/kiorex-passport-scan.ts`.
- **Mode** `KIOREX_PASSPORT_MODE=mock|real` (default `mock`). Mock runs the same code path with no network: token `kxhp1.mock.<scenario>.<person>_<nonce>`; scenarios `approve`, `partial` (name and date of birth only), `granted`, `deny`, `expire`, `revoke`, and the refusals `invalid`, `expired`, `replayed`, `revoked_token`, `wrong_scope`, `grant_required`, `disabled`, `not_configured`, `rate`. Single use per process; the mock pseudonym differs per organisation and another organisation's approval id is 404. Real mode signs like every other Kiorly to Kiorex call (`signKiorlyRequest`) with the tenant's `KIOREX_BOOKING` integration client key and webhook secret, to `${kiorexBaseUrl}/api/v1/partner/passport/redeem` and `.../approvals/:id` (`providerProduct: LAB`).
- **Endpoints** (permission `patients.write`, flag `lab.module`): `POST /patients/identity/passport/redeem {token}`, `GET /patients/identity/passport/approvals/:id`, `POST /patients/identity/passport/confirm {action: LINK | CREATE, kiorexPatientRef, patientId?, draft?}`. `GRANTED` returns only the granted fields, a `draft`, ranked `match` candidates (masked, with reasons) and `linkedPatientId`.
- **Never automatic.** Link only sets the pseudonym (no demographic edit, no merge). Create makes a NEW patient even if a reuse rule would have matched, because the staff member saw the candidates and chose it (audit `patient.passport_create`).
- **Where the ref lives:** new nullable `PatientRef.kiorexPassportRef` (unique per tenant; migration `20270415090000_passport_scan`), not `externalId` (the Kiorly / Kiorex order identity). The matcher sees it as external id system `kiorex-passport`.
- **Errors** (localized EN/AR): `PASSPORT_TOKEN_INVALID | _EXPIRED | _REPLAYED | _REVOKED`, `PASSPORT_WRONG_SCOPE`, `PASSPORT_GRANT_REQUIRED`, `PASSPORT_DISABLED`, `PASSPORT_NOT_AVAILABLE`, `PASSPORT_UNREACHABLE`, `PASSPORT_NOT_CONNECTED`, `PASSPORT_REF_ALREADY_LINKED`, `PATIENT_LINKED_TO_OTHER_PASSPORT`. Audit rows hold codes and counts only.

## Gaps
- Real mode is covered by a stubbed-fetch unit test only; it has not been run against a live Kiorex (needs `KIOREX_PASSPORT_MODE=real`, a registered LAB partner, `HEALTH_PASSPORT_KEYS` and the flag on Kiorex).
- The phlebotomy app and the reception booking form do not have the panel (they do not create patients).
- `PatientRef.phone` is stored as typed, so lookups use phone variants; a backfill to E.164 would allow one indexed value.
- Thresholds are the engine's uncalibrated defaults; the duplicates screen reads at most 5,000 active patients.
