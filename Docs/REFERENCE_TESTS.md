# Reference tests (LOINC) in Kiorly Lab (ADR-063)

The Test catalogue has a **Reference tests** tab, the default view for every lab: a **read-only** mirror of the LOINC based list the Kiorex platform holds. **No LOINC data ships with this code.** Until a super admin imports the LOINC table (the founder downloads it from loinc.org) and a second super admin approves it, the tab says the list has not been loaded and the lab works with its own tests.

## LOINC licence duties (built)
The required notice (verbatim from the licence, `LOINC_REQUIRED_NOTICE` in `@kiorex/contracts`) and the LOINC release number are shown above the list at all times, even before any data; every code is shown with its LOINC code and name; a code with a third-party copyright notice shows it in the list and in the adopt dialog; the platform export carries the notice in its header. Deprecated codes are kept but hidden by default and cannot be adopted.

## What a lab can do
- Browse and search (Arabic aware: test name, Arabic name, component, LOINC code), filter by LOINC class, specimen system, "in my catalogue", show deprecated.
- **Adopt**: creates the lab's own `TestDefinition` with the LOINC code stored beside the lab's own code (`loincCode`, `referenceItemId`, `referenceVersionAtAdoption`). The lab sets its **own code, price, specimen, turnaround, section** (suggested from the LOINC class, confirmed by the lab) and the **unit** of the result field; the Arabic name is a draft from the list that the lab can change. One result field (analyte) with the same code is created, or existing analytes can be linked (API `analyteCodes`). **No reference interval, result, price or stock is ever copied or invented.**
- The LOINC code of an adopted test is locked (`LOINC_LOCKED`); everything else of the lab's test stays editable.
- **Own tests**: a lab may type a LOINC code on its own test (check digit validated; it links nothing). `GET suggest?testId=` ranks list entries by name and specimen, and a person links one (`POST link`); the link stores only the standard's identity.
- **The list changed**: a lab's test whose LOINC entry was updated, deprecated or withdrawn is flagged; "Mark as seen" moves only the recorded version.

## Sync
Same design as the Pharmacy: `ReferenceSyncService` pulls `.../LAB_LOINC/snapshot` every 15 minutes and on "Update now" with the control-plane product key when the product has one, otherwise with the Lab's DEDICATED feed credential (`KIOREX_REFERENCE_FEED_CLIENT_KEY/SECRET`, its own pair, never the plan-price pair, no fallback); the address is `KIOREX_REFERENCE_FEED_URL` (set by the registry), verifies signature and schema, applies in ONE transaction into the tenant-agnostic mirror `ReferenceLabTest`, keeps the previous version on any failure. A database trigger refuses every write that is not the sync's own transaction.

## API (`/api/v1/catalogue/reference`)
`GET status|facets|tests|tests/:itemKey|suggest|changes`, `POST tests/:itemKey/adopt`, `POST sync`, `POST link`, `POST changes/:testId/acknowledge`. `catalogue.read` / `catalogue.write` (and the `lab.module` flag for writes). `PUT /catalogue/tests/:id` accepts an optional `loincCode`.

## Data (migration `20270320090000_reference_tests_mirror`, additive)
`TestDefinition` gains `loincCode`, `referenceItemId`, `referenceVersionAtAdoption`; `Analyte` gains `loincCode`, `referenceItemId` (all nullable); new tables `ReferenceCatalogueState`, `ReferenceLabTest`; extension `pg_trgm` is created if missing (a trusted extension on PostgreSQL 13+: the database owner may create it).

## Tests
`test/reference-tests.e2e.test.ts` (private database, fake signed feed, TEST data only), web logic unit tests, Playwright `apps/web/e2e/reference-tests.spec.ts`.
