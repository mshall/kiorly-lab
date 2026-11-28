# Catalogue reset and catalogue import (CSV / Excel)

Two features for ONE lab's own test catalogue (tests, prices, panels). Both are scoped by `orgId` taken from the authenticated staff row: other labs, the platform reference tests list (LOINC mirror, ADR-063, `/catalogue/reference`) and platform data are never read or written by them. Reference intervals are never copied or created.

Where in the product: Test catalogue page (header buttons **Import tests** and **Reset catalogue**, and the undo banner) and Settings > Import / units (a card that opens the same import wizard; the older CSV import for analytes with ranges stays below it).

## 1. Reset catalogue

**Architecture decision: soft delete (archive), never hard delete.** Orders, results, invoices and their price snapshots point at test rows (`OrderItem.testId`, `TestAnalyte`), and a lab must be able to continue open work. A reset therefore marks rows instead of removing them:

| Table | Change on reset |
|---|---|
| `TestDefinition` | `archivedAt = now`, `active = false`, `archiveBatchId` (DB check: archived implies inactive) |
| `TestPackage` (panels) | `archivedAt`, `archiveBatchId` |
| `PriceListItem` (current rows of those tests and panels, every price list) | closed with `effectiveTo = now`, `closedByBatchId` (the versioned history stays) |
| `CatalogueArchiveBatch` (new) | one row per reset: kind (`RESET` or `IMPORT_REPLACE`), actor, `expiresAt` (30 days), counts, ids that were already inactive, `undoneAt` |

Kept untouched: orders, order items and their price snapshots, results, invoices, result fields (analytes) with their reference intervals, critical rules, QC, the platform reference list.

Every path that lists, orders, prices or publishes tests already filters `active = true` or now `archivedAt IS NULL` (catalogue lists, order creation, add-tests, the Kiorex catalogue feed, setup checklist, starter catalogue, reference adopt). Codes are unique among LIVE rows only (partial unique indexes `TestDefinition_orgId_code_live_key`, `TestPackage_orgId_code_live_key`, and the reference-entry index), so a code is free again after a reset.

**Undo.** `POST /catalogue/reset/:batchId/undo` within 30 days restores the whole batch: tests (keeping the lab's earlier inactive state), panels and the closed price rows. Rows whose code is taken again by a live test (or whose reference entry was adopted again) stay archived and are reported (`skipped`). After 30 days the batch can no longer be restored in one step (410 `UNDO_EXPIRED`); the archived rows stay in the database because orders point at them (there is no hard-delete job by design: a clinical record system keeps what results reference).

**Open orders.** An open order is not released and not cancelled and has a live item on a catalogue test. A reset with open orders is refused with 409 `OPEN_ORDERS_REFERENCE_TESTS {openOrders}` unless the request carries `acknowledgeOpenOrders: true`. Those orders keep working (results can still be entered and released); only new orders cannot use the archived tests.

**Safety gates.** Permission `catalogue.reset` (new, OWNER and LAB_DIRECTOR only), flag `lab.module`, typed confirmation (the lab name, case and spacing insensitive, or the word `RESET`; 400 `CONFIRMATION_MISMATCH`), `Idempotency-Key` replay, an advisory lock per lab (a reset, an undo and an import apply never overlap), rate limit 3 resets per hour per lab, audit `catalogue.reset` / `catalogue.reset.undo` / `catalogue.backup.download` (ids and counts only).

**API** (`/api/v1/catalogue`): `GET reset/summary` (what is removed, what is kept, open orders with examples, Kiorex connection, the undoable batch), `GET reset/batches`, `GET reset/backup.csv?kind=tests|panels` (UTF-8 with BOM, spreadsheet-formula safe, the tests file uses the import columns so it can be imported again), `POST reset {confirmText, acknowledgeOpenOrders?}`, `POST reset/:batchId/undo`.

**UI.** Modal with danger iconography, live counts "will be removed" and "stays as it is", open-orders notice with a required checkbox, Kiorex notice, backup button (CSV, plus panels CSV), typed confirmation with live match feedback, destructive button disabled until valid and with a loading state, success toast, and a persistent undo banner (days left) on the catalogue page. EN and AR (RTL), labelled controls, focus trap and Escape from the shared Modal, mobile layout (stacked cards, full width buttons).

## 2. Import tests from CSV or Excel

Existing before: Settings > Import accepted CSV text for analytes (with ranges) and tests that needed analytes to exist, and the Reference tests tab could Adopt one LOINC entry at a time. This extends them instead of duplicating: the legacy CSV import is unchanged; the new wizard creates the same shape as Adopt (a test with ONE result field with the same code, the lab's own price, specimen, turnaround and unit) in bulk, and an optional LOINC code is stored the way an own test's LOINC code is (check digit validated, no link to the list, no interval).

**Flow:** template download (CSV or Excel with a Notes sheet) > upload (`.csv`, `.xlsx`, at most 3 MB and 5,000 rows, 60 columns) > column mapping with auto-detect (English and Arabic header synonyms) > mode > dry run with per-row result and a downloadable problems CSV > confirm.

**Files.** CSV encodings UTF-8 (with or without BOM), UTF-16 (BOM) and Windows-1256 (older Arabic Excel); delimiter comma, semicolon or tab; Arabic-Indic digits and decimal separators in prices; control characters, zero-width and bidi marks are stripped, text is NFC. The `.xlsx` reader (`bulk/xlsx.ts`, fflate) reads the first visible sheet's cell text only: no formulas are evaluated, zip parts are limited to the workbook map, shared strings and worksheets, each at most 25 MB unzipped. Spreadsheet formula injection is neutralised on every CSV the API produces.

**Fields:** code (required, 1 to 32 of A-Z 0-9 . _ -), name English (required; the Arabic name is used when it is empty), name Arabic, LOINC, specimen (required for new tests), unit, price (required for new tests, 0 allowed), turnaround (minutes, or `2h`, `90 min`, `1d`), section, container, volume, fasting. Rows with a code starting `EXAMPLE-` (the template examples) are refused.

**Modes**
- `ADD_ONLY` add new tests only: an existing code is skipped, never overwritten.
- `UPDATE` update existing tests by code and add new codes: only mapped, non-empty cells change a value; a price change is a new `PriceListItem` version; the unit updates the single result field of a test; a LOINC code locked by an adoption (`referenceItemId`) is refused for that row.
- `REPLACE` reset first, then import, in ONE transaction (needs `catalogue.reset`, the typed confirmation and the open-orders acknowledgement). Undo of the batch archives the imported rows again and restores the old catalogue.

**Dry run, then confirm.** `POST bulk-import/runs` stores the upload (`CatalogueImportRun`, rows as uploaded, purged after 7 days), `POST runs/:id/preview {mode, mapping?}` validates and returns summary, issues and a hash of rows, mapping, mode and the lab's current catalogue, `POST runs/:id/apply {previewHash, skipInvalid?, ...}` recomputes the plan inside the write transaction and refuses with 409 `STALE_PREVIEW` if anything changed since the dry run. Any invalid row blocks the import (422 `IMPORT_INVALID`) unless `skipInvalid` is chosen.

**Atomic and idempotent.** The apply is one database transaction (bulk inserts for tests, result fields, links and price rows, versioned updates): all or nothing, no half import, so there is no progress to resume; the UI shows a busy state. Applying the same run again returns the stored result (`replayed: true`); `Idempotency-Key` is also honoured; a second upload of the same file plans zero changes (add-only: all skipped; update: all unchanged). A unique-code race inside the transaction fails the whole import with 409 `CATALOGUE_CHANGED` and the run can be retried. An existing result field with the same code is reused (reported as `reusedResultFields`), never duplicated or changed.

**Limits and throttles (per lab):** upload 20 per hour, preview 60, apply 10, reset 3, undo 6, backup 20 (`CATALOGUE_RATE_SCALE` multiplies them in tests). Permissions: `catalogue.write` for import (owner, lab director, branch manager), `catalogue.reset` for reset and replace.

**API** (`/api/v1/catalogue/bulk-import`): `GET template.csv|template.xlsx`, `POST runs {filename, contentBase64}`, `POST runs/:id/preview`, `GET runs/:id`, `GET runs/:id/rows?filter=all|errors|warnings|changes&offset&limit`, `GET runs/:id/errors.csv`, `POST runs/:id/apply`.

## 3. Data (migration `20270325090000_catalogue_reset_import`, additive)
Columns `TestDefinition.archivedAt|archiveBatchId|importRunId`, `TestPackage.archivedAt|archiveBatchId`, `PriceListItem.closedByBatchId`; tables `CatalogueArchiveBatch`, `CatalogueImportRun`; the unique indexes on `(orgId, code)` become partial (live rows only) and the reference-entry index ignores archived rows. Nothing is dropped from existing data. No backfill is needed.

## 4. Tests
API unit `src/modules/catalogue/bulk/bulk.node.test.ts`, API e2e `test/catalogue-reset-import.e2e.test.ts` (tenant isolation, permissions, audit, rate limit, open orders, idempotency, atomicity, undo, replace, xlsx), web unit `catalogue-bulk.logic.node.test.ts`, Playwright `apps/web/e2e/catalogue-bulk.spec.ts` with `playwright.catalogue-bulk.config.ts` (private stack: database `lab_catreset_e2e`, API 3294, Vite 5294; 1280 and 360 px, EN and AR, light and dark, axe).

## 5. Not covered
Panels are archived and restored by a reset but cannot be imported yet (panel CSV is export only). A hard purge of archived rows after the undo window is intentionally not built. The import creates one numeric result field per test: text or choice result types are set in the catalogue afterwards.
