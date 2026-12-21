# Product areas

Lab engine, staff screens, field visits, nurse samples, report verification, catalogue import, connect wizard, identity, reference tests and subscription.

> Consolidated 1 Dec 2026 from 10 documents; the earlier files stay in git history. Status labels are unchanged.

## Contents

1. Catalogue reset and catalogue import (CSV / Excel)
2. Home collection on `@kiorly/field-visit` (KLORD04, ADR-030)
3. Connect to Kiorly (Kiorly Lab), ADR-040
4. Laboratory engine additions (stage 2, 30 Nov 2026)
5. Laboratory programme: staff screens (stage 2 web)
6. Nurse-collected samples (KLORD05, KNLAB01, KLORD02, KLCRIT02)
7. Patient identity (Kiorly Lab)
8. Reference tests (LOINC) in Kiorly Lab (ADR-063)
9. Report verification v2 (ADR-064)
10. Recurring subscription, auto-renew and Lite (SUB-01, Lab)

---

## Catalogue reset and catalogue import (CSV / Excel)

_Former file: `Docs/PRODUCT_AREAS.md`_

Two features for ONE lab's own test catalogue (tests, prices, panels). Both are scoped by `orgId` taken from the authenticated staff row: other labs, the platform reference tests list (LOINC mirror, ADR-063, `/catalogue/reference`) and platform data are never read or written by them. Reference intervals are never copied or created.

Where in the product: Test catalogue page (header buttons **Import tests** and **Reset catalogue**, and the undo banner) and Settings > Import / units (a card that opens the same import wizard; the older CSV import for analytes with ranges stays below it).

### 1. Reset catalogue

**Architecture decision: soft delete (archive), never hard delete.** Orders, results, invoices and their price snapshots point at test rows (`OrderItem.testId`, `TestAnalyte`), and a lab must be able to continue open work. A reset therefore marks rows instead of removing them:

| Table | Change on reset |
|---|---|
| `TestDefinition` | `archivedAt = now`, `active = false`, `archiveBatchId` (DB check: archived implies inactive) |
| `TestPackage` (panels) | `archivedAt`, `archiveBatchId` |
| `PriceListItem` (current rows of those tests and panels, every price list) | closed with `effectiveTo = now`, `closedByBatchId` (the versioned history stays) |
| `CatalogueArchiveBatch` (new) | one row per reset: kind (`RESET` or `IMPORT_REPLACE`), actor, `expiresAt` (30 days), counts, ids that were already inactive, `undoneAt` |

Kept untouched: orders, order items and their price snapshots, results, invoices, result fields (analytes) with their reference intervals, critical rules, QC, the platform reference list.

Every path that lists, orders, prices or publishes tests already filters `active = true` or now `archivedAt IS NULL` (catalogue lists, order creation, add-tests, the Kiorly catalogue feed, setup checklist, starter catalogue, reference adopt). Codes are unique among LIVE rows only (partial unique indexes `TestDefinition_orgId_code_live_key`, `TestPackage_orgId_code_live_key`, and the reference-entry index), so a code is free again after a reset.

**Undo.** `POST /catalogue/reset/:batchId/undo` within 30 days restores the whole batch: tests (keeping the lab's earlier inactive state), panels and the closed price rows. Rows whose code is taken again by a live test (or whose reference entry was adopted again) stay archived and are reported (`skipped`). After 30 days the batch can no longer be restored in one step (410 `UNDO_EXPIRED`); the archived rows stay in the database because orders point at them (there is no hard-delete job by design: a clinical record system keeps what results reference).

**Open orders.** An open order is not released and not cancelled and has a live item on a catalogue test. A reset with open orders is refused with 409 `OPEN_ORDERS_REFERENCE_TESTS {openOrders}` unless the request carries `acknowledgeOpenOrders: true`. Those orders keep working (results can still be entered and released); only new orders cannot use the archived tests.

**Safety gates.** Permission `catalogue.reset` (new, OWNER and LAB_DIRECTOR only), flag `lab.module`, typed confirmation (the lab name, case and spacing insensitive, or the word `RESET`; 400 `CONFIRMATION_MISMATCH`), `Idempotency-Key` replay, an advisory lock per lab (a reset, an undo and an import apply never overlap), rate limit 3 resets per hour per lab, audit `catalogue.reset` / `catalogue.reset.undo` / `catalogue.backup.download` (ids and counts only).

**API** (`/api/v1/catalogue`): `GET reset/summary` (what is removed, what is kept, open orders with examples, Kiorly connection, the undoable batch), `GET reset/batches`, `GET reset/backup.csv?kind=tests|panels` (UTF-8 with BOM, spreadsheet-formula safe, the tests file uses the import columns so it can be imported again), `POST reset {confirmText, acknowledgeOpenOrders?}`, `POST reset/:batchId/undo`.

**UI.** Modal with danger iconography, live counts "will be removed" and "stays as it is", open-orders notice with a required checkbox, Kiorly notice, backup button (CSV, plus panels CSV), typed confirmation with live match feedback, destructive button disabled until valid and with a loading state, success toast, and a persistent undo banner (days left) on the catalogue page. EN and AR (RTL), labelled controls, focus trap and Escape from the shared Modal, mobile layout (stacked cards, full width buttons).

### 2. Import tests from CSV or Excel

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

### 3. Data (migration `20270325090000_catalogue_reset_import`, additive)
Columns `TestDefinition.archivedAt|archiveBatchId|importRunId`, `TestPackage.archivedAt|archiveBatchId`, `PriceListItem.closedByBatchId`; tables `CatalogueArchiveBatch`, `CatalogueImportRun`; the unique indexes on `(orgId, code)` become partial (live rows only) and the reference-entry index ignores archived rows. Nothing is dropped from existing data. No backfill is needed.

### 4. Tests
API unit `src/modules/catalogue/bulk/bulk.node.test.ts`, API e2e `test/catalogue-reset-import.e2e.test.ts` (tenant isolation, permissions, audit, rate limit, open orders, idempotency, atomicity, undo, replace, xlsx), web unit `catalogue-bulk.logic.node.test.ts`, Playwright `apps/web/e2e/catalogue-bulk.spec.ts` with `playwright.catalogue-bulk.config.ts` (private stack: database `lab_catreset_e2e`, API 3294, Vite 5294; 1280 and 360 px, EN and AR, light and dark, axe).

### 5. Not covered
Panels are archived and restored by a reset but cannot be imported yet (panel CSV is export only). A hard purge of archived rows after the undo window is intentionally not built. The import creates one numeric result field per test: text or choice result types are set in the catalogue afterwards.

---

## Home collection on `@kiorly/field-visit` (KLORD04, ADR-030)

_Former file: `Docs/PRODUCT_AREAS.md`_

Rev 2.3. The Lab consumes the shared package; it never re-implements the lifecycle, the privacy rule or the safety protocol.

### Consuming the package
`@kiorly/field-visit` 0.1.0 is built in `clinics-management/packages/field-visit` and is not published (NEEDS_HUMAN: registry access). The built package is **vendored as a tarball**: `vendor/kiorly-field-visit-0.1.0.tgz`, referenced as `"@kiorly/field-visit": "file:../../vendor/kiorly-field-visit-0.1.0.tgz"` in `apps/api/package.json` (so a standalone clone installs with `npm ci`). To update: `npm pack` in the package (after `npm run build -w @kiorly/field-visit`), replace the tarball, bump the filename in `apps/api/package.json`, `npm install`. A breaking change in the package is a major with 90-day dual support (ADR-027). Contracts: `@kiorly/contracts` 1.5.0 (`../../../kiorly-contracts/dist-pack/kiorly-contracts-1.5.0.tgz`).

### Where the package is used
| Need | Package API | Lab code |
|---|---|---|
| Status machine, geostamp check-in, no-show rules | `applyEvent`, `noShowAllowed` | `modules/field-safety/field-lifecycle.service.ts` (`HomeCollection.status` <-> `VisitState`, `field-visit-map.ts`) |
| Coverage zones (HVBK01) | `isInCoverage`, `buildTravelMatrix`, `normalizeDistrictId` | `OrdersService.bookHome`, `PUT /labs/:id/coverage` (`Lab.coverageDistricts/maxTravelMinutes/startDistrictId/travelMatrix`) |
| Travel buffers 30/30, daily cap, travel feasibility (HVCFG01/03) | `canBook`, `DEFAULT_TRAVEL_BUFFERS` | `HomeCollectionService.assign` (`Tenant.homeBufferBeforeMin/AfterMin/homeDailyCap`) |
| Coarse geostamps | `coarsen` (inside `applyEvent`) | `HomeCollection.history` (JSON) |
| Address privacy (HVPRV01, BR52) | `canViewAddress`, `maskedAddress` | `presentHomeCollection` on every home-collection read |
| Safety timer / SOS / alert delivery (HVSAF01/02, BR61) | `evaluateSafety`, `answerSafetyPrompt`, `buildSos`, `deliverSafetyAlert` | `field-safety.service.ts`, `lab-safety-dispatchers.ts` (SMS then WhatsApp through the messaging port, mock by default) |

### Safety protocol (never switchable, ADR-025)
- Constants come from the package: prompt 30 min after the planned end, answer window 10 min, delivery SLA 60 s, emergency numbers 123 / 122.
- The org safety contact (`Tenant.safetyContactName/Phone`, Settings) is mandatory before a collector can depart, SOS or leave (`409 SAFETY_CONTACT_REQUIRED`).
- Timer: `FieldSafetyService.tick(now)` every 10 s (runs unless `NODE_ENV=test`; there is deliberately no flag, plan or env switch; `TIMERS_ENABLED` is not honoured). Prompts and alerts fire once; an alert that could not be delivered is stored (`SafetyAlert.delivered=false`) and retried every tick; a late delivery is recorded `withinSla=false`.
- Alerts carry ids, coarse last position and emergency numbers only. SOS live location is delivered to the contact and **not stored**.
- "Leave visit - unsafe": category reason only, order stays `AWAITING_COLLECTION`, `FAILED`/no-show is refused afterwards, the safety contact is alerted. A collector on site who cannot collect ends the visit with `/fail` (status `FAILED`, timer stops).
- `modules/field-safety/` is a registered safety path: `safety-controls.node.test.ts`, the flags-off suite and `home-safety.e2e.test.ts` fail if a flag, entitlement or env switch appears there. With `lab.home_collection` OFF (or after a plan downgrade) SOS, "I'm OK", leave-unsafe and the timer keep working for a collector already in the field; starting new visits stays a feature endpoint.
- Protocol numbers are CMO-signed-protocol territory (gate GHV2 equivalent for labs: NH-LB-035). Real alert channels are mocked until the provider go-live pass.

### Not done / follow-ups
- Home address is stored as plain text in `HomeCollection.address` (Clinic encrypts a snapshot): column encryption with the platform KEK is a follow-up.
- Reception sees the district only once a collection is assigned: dispatchers who must phone patients need a policy decision (NH-LB-031).
- The Kiorly `labSlots` read side does not filter by district (the contract has no district parameter); coverage is enforced at booking (`OUT_OF_COVERAGE`).

---

## Connect to Kiorly (Kiorly Lab), ADR-040

_Former file: `Docs/PRODUCT_AREAS.md`_

Kiorly Lab works fully on its own. **Connect to Kiorly** (`/kiorly-connect`) guides an organisation that started standalone through joining the marketplace later.

- **Checklist.** `GET /api/v1/kiorly-connect` returns the steps computed from real state, each `done | action_needed | waiting_kiorly | blocked`, with a deep link to fix it. Lab site, test catalogue, price list completeness (every active test priced on the default list), opening hours, optional home collection, licence number per lab and an uploaded licence document, payout LABEL placeholder, terms. State is an append-only snapshot in `AuditLog` (`entityType KiorlyConnect`): no schema change.
- **Request.** `POST /api/v1/kiorly-connect/request` issues a `KIORLY_BOOKING` client, switches the tenant to INTEGRATED, and sends the signed request. Kiorly runs a signed handshake against `/integration/v1/tests`.
- **Secrets.** Stored sealed in `IntegrationClient`; returned only in the rotation response; never logged or audited.
- **Enrolment code (contracts 1.9.0).** The "Request to go live" step asks for the one-time enrolment code Kiorly ops create for this organisation (Partner onboarding > Enrolment codes). The first request is signed with it; Kiorly answers with an intake key (shown once) which the product keeps sealed in its own settings column (`Tenant.kiorlyIntakeKeyEnc`, migration `20261126100000_kiorly_intake_key`, backfilled from the last connect snapshot; the append-only audit snapshot no longer carries it, old snapshots keep their sealed copy) and signs every later request with (re-submit, credential rotation). Signing uses `@kiorly/contracts` 1.9.0 (`signIntakeRequest`, `deriveIntakeSigningKey`, `newIntakeNonce`), not a local copy. The code is held in the form only and is never stored. Wrong, used, expired or revoked codes all answer the same way (`ENROLMENT_CODE_REJECTED`). The old shared-webhook-secret signing is gone. Protocol: INTEGRATION.md in the workspace root and `kiorly-contracts` 1.9.0.
- **Status.** The product polls Kiorly with a status token it derives itself (HMAC of the organisation id); nothing is stored. Rejection returns the organisation to standalone.
- **After Go live.** The page offers to make Kiorly Passport the default sign-in (`defaultSignInMethod`) and to invite staff to link their phone.
- **Tests.** ``integration/kiorly-connect.node.test.ts`, `web/src/features/kiorly/kiorly-connect.node.test.ts``; end to end: `e2e/test/22-standalone-connect.e2e.ts` in the workspace repo.
- **Not done / needs a human.** Counsel-approved terms and fee wording, real notification providers, real launch-gate evidence, the production hand-over channel for enrolment codes.

### Front door: the state-aware Kiorly tab (ADR-040 amendment)

The nav item **Connect to Kiorly** (owner/director, `settings.manage`) opens a front door that picks one of five states from real state (`GET /api/v1/kiorly-connect/front-door`): NOT_CONNECTED (landing and Talk to us), IN_PROGRESS (progress and next step; the full checklist is at `/kiorly-connect/steps`), WAITING (what happens next), LIVE (dashboard) and ATTENTION (paused, changes requested, rejected: decision banner plus what is missing). Live shows Kiorly bookings this month (bookings, resulted, cancelled), recent Kiorly bookings without patient names and the lab sites. Flags are append-only audit marks (`KiorlyFrontDoor`). Fees charged, rating and pause/resume are not available in the lab product, so they are not shown.
- **Wording.** All marketing text is the `kiorlyMarketing` namespace (the `kiorlyMarketing` block of `apps/web/src/locales/en.json` and `ar.json`). **NEEDS_HUMAN: founder and counsel approve it before launch.** It states no price and no patient number; the fee sentence is built from the published fee schedule when there is one, otherwise it says the fees are confirmed by the Kiorly team.
- **Talk to us.** Inline form (no pop-up): name, role, phone and/or e-mail, preferred time, optional note, consent to be contacted. Sent signed to Kiorly (`POST /partners/v1/leads`, secret `KIORLY_LEAD_SIGNING_SECRET`, dev default outside production only; production value in Secrets Manager `/kiorly-lab/<env>/kiorly-lead-signing`, written by kiorly-marketplace `scripts/setup-partner-lead-secret.sh <env>`, wired by OpenTofu `lead_signing_secret` / `lead_signing_secret_inject`; `/health/ready` shows `leadSigning` configured or not, never the value); it becomes a lead in Kiorly ops > Partner leads. Viewing the tab while standalone and pressing Start connecting send one PHI-free funnel marker each (organisation id and product only).
- **Home card.** One card on the home dashboard for standalone organisations. It is a pending action and has NO dismiss control (founder decision, 28 Nov 2026): it stays until the connection step is done, then disappears by itself. The earlier per-user dismissal (web library `dismissed-cards`, the card "Show again" button) was removed; the API route `/me/preferences/dismissed-cards` stays as an unused preference store.
- **Tests.** Unit: `kiorly-front-door.node.test.ts` (state mapping, form validation, signing) and the locale parity tests; Playwright `e2e/kiorly-tab.spec.ts` with `playwright.kiorly-tab.config.ts` (every state, widths 360 to 2560, Arabic RTL, dark, axe, home card); real stack: `e2e/test/24-kiorly-front-door.e2e.ts` in the workspace repo.
- **Not done.** Fees charged, rating and pause/resume on the live dashboard; the home-card dismissal is per browser.

---

## Laboratory engine additions (stage 2, 30 Nov 2026)

_Former file: `Docs/PRODUCT_AREAS.md`_

What was added to `kiorly-lab` for the Laboratory programme, where it lives, how it is switched, and what is deliberately not claimed. Decisions: `_docs/adr/ADR-080` to `ADR-090` in the workspace. Nothing here is deployed. Synthetic data only.

| Area | Routes (prefix `/api/v1`) | Switch or default | Not claimed |
|---|---|---|---|
| Report revocation events, maker-checker (ADR-080) | `POST /reports/:id/revoke`, `/report-revocations/*`, `PUT /settings {reportRevokeApproval}` | second signatory by default with 2+ signatories; one signatory revokes and the exception is flagged | consumers (Kiorly, Clinic) must implement `LabReportRevoked` |
| Structured results to the vault (ADR-080) | on release with channel `KIORLY_VAULT` | needs the vault consent reference `vaultConsentToken` on the order | the vault side is not built here |
| Gateway credential, dedupe, unmatched queue, device registry (ADR-081) | `/analyzers/gateway/*`, `/analyzers/gateways`, `/analyzers/unmatched`, `/analyzers/device-models` | per-gateway key, 90 days, rotation grace | no instrument was connected; nothing is `HARDWARE_VALIDATED` |
| Result lifecycle (ADR-082) | `POST /results/:id/entered-in-error`, `/analytes/:id/measuring-ranges`, interval `instrumentId` | no range or instrument interval until a lab enters one | `>limit` reporting not built |
| Critical fallback (ADR-083) | `/critical/on-call`, `/critical-alerts/:id/manual-escalation`, `/critical/outages`, `/critical/delivery-issues` | existing chain unchanged until contacts are added | who is on call is the lab's decision (D-L06) |
| Specimen exceptions, global id (ADR-084) | `/specimens/:id/exception/relabel`, `/reassign`, `/specimens/global/:id` | needs witness and reason | never across patients |
| Indicators (ADR-085) | `GET /ops/sli`, `/ops/sli/definitions`, `/ops/metrics` | `analytics.read` | targets are unvalidated proposals; see `KPI_DEFINITIONS.md` |
| Facility verification, policy, switches (ADR-087) | `/facility`, `/participation`, `/policy/rules`; platform side `/integration/v1/facility/*` | nothing verified without evidence and two reviewers; three switches off for standalone | no Egyptian rule list is shipped (needs counsel) |
| Electronic lab orders (ADR-088) | `POST /integration/v1/lab-order-events`, `/electronic-orders/*`, reflex authorisations | prescriber must be marked verified by the issuer | issuer side is in other repositories |
| Lab Network (ADR-089) | `/network/*` | B2B referral switch on both sides | no payment rail; no merge of received results into the sender's patient report |
| Inventory, quality, AI assist, consolidated reports, storefront, inbox (ADR-090) | `/inventory/*` additions, `/quality/*` additions, `/ai-assist/*`, `/reports/consolidated`, `/scheduled-reports`, `/storefront`, `/public/storefront/*`, `/inbox/*` | AI assist: both `AI_ASSIST_ENABLED=true` and the lab setting; inbox mock only | no model, no real WhatsApp; the staff screens are described in `PRODUCT_AREAS.md` |

### Environment
`AI_ASSIST_ENABLED` (default unset = off). All existing variables unchanged. `REPORT_ATTESTATION_KEY` is still required before deployment (NH-LB-050).

### Migrations (additive, in order)
`20270327` revoke and maker-checker, `20270328` gateway, `20270329` result lifecycle (one unique index loosened), `20270330` critical on-call, `20270331` specimen exceptions, `20270401` facility, policy, switches, `20270402` electronic orders, `20270403` Lab Network, `20270404` P1 extras. Adding enum values and columns only; tenants keep working before and after. Rollback: the previous API ignores the new tables and columns.

### Tests
`npm run test:unit`, `npm run test:e2e` in `apps/api`; `npm test` in `apps/web`; the `/verify` browser spec: `npx playwright test -c playwright.verify.config.ts` (private database `lab_verify_e2e`, ports 3295 and 5295).

---

## Laboratory programme: staff screens (stage 2 web)

_Former file: `Docs/PRODUCT_AREAS.md`_

For lab staff and for whoever tests or supports the Lab. Everything here is built on the stage 2 APIs (`PRODUCT_AREAS.md`). Nothing is deployed. All data in tests is synthetic. No real analyzer, WhatsApp account, payment rail or accreditation is involved or claimed.

Every screen follows the Lab design system: English and Arabic (right to left), light and dark, 360 to 1280 px, loading, empty, error and validation states, a confirmation dialog before every high-risk action, and navigation entries that appear only for roles allowed to use them. Arabic text is machine-drafted and needs a native review (NH-LB-067).

### Where things are

| Screen (menu) | Address | Needs (to see it) | What it does |
|---|---|---|---|
| Verification and policy (Network and compliance) | `/compliance` | `dashboard.read`; editing needs `settings.manage` | Facility verification and accreditation, country policy rules, the three participation switches |
| Lab Network (Network and compliance) | `/network` | `dashboard.read`, tabs by `orders.read` and `billing.read` | Partners, offers, quotes, referral orders with custody, results received back (read only), B2B invoices, disputes, settlement |
| Electronic orders (Front desk) | `/intake` | `orders.read` | Orders sent by clinics and doctors, verified and unverified labels, cancel and supersede notices, accept for a patient, reflex authorisation |
| Critical fallback (Laboratory) | `/critical-fallback` | `critical.read`; contacts need `critical.configure`; outage and manual escalation need `critical.ack` | On-call contacts, outage procedure, manual escalation, delivery problems |
| Report revocations (Laboratory) | `/revocations` | `reports.read`; request and decide need `reports.sign` | Request and approve withdrawing a signed report |
| Specimen exceptions (Laboratory) | `/specimen-exceptions` | `specimens.read`; changes need `specimens.exception` | Look up a specimen by global id; relabel or move to another order of the same patient, with witness |
| Devices and gateways (Laboratory) | `/devices` | `qc.read`; keys need `instruments.manage` | Gateway keys (rotate, revoke), device registry with validation badge, unmatched analyzer results |
| Stock safety (Quality and stock) | `/inventory-extras` | `inventory.read`; changes need `inventory.manage` | Opened stability, quarantine, recalls, supplier returns, transfers |
| Audits and competency (Quality and stock) | `/quality-extras` | `quality.read`; changes need `quality.manage` or `quality.log` | Internal audits, management review, competency, accreditation evidence |
| KPI dashboard (Business) | `/kpi` | `analytics.read` | Service indicators with their exact definitions |
| Multi-branch reports (Business) | `/consolidated` | `analytics.read` | One report over all branches, CSV, scheduled exports |
| Storefront (Business) | `/storefront`, public page `/s/<name>` | `dashboard.read`; editing needs `settings.manage` | White-label booking page settings, booking requests, preview |
| Conversations (Business) | `/inbox` | `queue.manage` | WhatsApp-style inbox, MOCK ONLY |

The critical alerts screen (`/critical`) now shows the outage procedure while an outage is declared, and links to the fallback screen.

### How each part behaves

**Facility verification.** The lab enters licence, director and an evidence reference and submits. Two different Kiorly platform reviewers decide through the signed platform route; this screen never approves the lab. "Verified" appears only after both. While the record is under review, verified or suspended it is locked. An accreditation entered here is shown as "claimed by the lab (not verified)" until the platform verifies the certificate, and as expired after its end date. History shows who acted (lab staff, platform reviewer or the expiry sweep).

**Policy rules.** Rules are versioned with effective dates. One person proposes, a different person approves (the proposer sees "a different person must approve"). A retired rule is a proposed version. The lab types its own rules and their source; no Egyptian list is shipped (NH-LB-056).

**Participation switches.** Marketplace, verification network and B2B referral. Turning one on needs a verified facility (and connected mode for the marketplace). Turning one off is always allowed and the dialog explains what stays: records are never deleted, work in progress continues, the audit trail names who turned it off. A connected lab that has never touched the switches keeps its marketplace behaviour (legacy default) and the screen says so.

**Lab Network.** Invite by the other lab's code; only the invited lab accepts. A quote is a frozen snapshot of the partner's offer. A referral needs a quote, the patient's consent and at least one specimen. Receipt is by global specimen id, with a reason per unsuitable specimen. Received results are read only, with the performing lab's name; they are not merged into the sender's patient report. There is no payment rail: the payer records a payment, the issuer confirms it. Disputes are raised by the payer and resolved by the issuer (credit, reject, withdraw).

**Critical fallback.** The existing escalation chain cannot be switched off. Contacts (level 0 is notified at once, 1 and 2 on escalation), an outage record with a written procedure shown to staff, manual escalation logged on an alert (phone call, in person), and failed deliveries. Who is on call is the lab's decision (D-L06).

**Devices.** A gateway key is shown once; rotate gives the old key a grace period; revoke is final. The validation badge shows exactly what was tested: "simulated only", "protocol tested, no instrument was connected", "validated on the physical instrument (evidence reference)" or "not registered". Raising a status needs an evidence reference; "validated on the instrument" needs the owner or director. Unmatched analyzer results are never applied automatically; linking one needs a specimen id and a patient-safety check, dismissing needs a reason.

**Electronic orders.** The label "Prescriber verified by the issuer" or "Prescriber NOT verified" is always shown; an unverified order is refused and cannot be accepted. The platform's attestation is described as not a legally recognised signature. Cancelled and replaced orders stay in the list with a notice. A possible duplicate must be confirmed before accepting. Tests added by an amendment are never created automatically: each needs a reflex authorisation (reason, charge confirmation, approval by someone who can validate results).

**Revocations.** A signed report is never deleted. With two or more signatories a different signatory must approve; otherwise one signatory can revoke and the screen shows the recorded exception.

**KPI dashboard.** Only measured values. An empty window says "no data yet". Process-local figures say they cover this server only. Targets are shown as proposals that no load test has validated (`KPI_DEFINITIONS.md`).

**Storefront and inbox.** The storefront carries the lab's own name and colour, no Kiorly branding, no verification claim; a request is not an order until staff confirm it. The inbox is mock: messages come only from the simulator, free-form replies are blocked 24 hours after the contact's last message, and report links never go through it (NH-LB-061).

### Tests

- Web unit tests (`npm test` in `apps/web`): locale parity (EN and AR), every enum value has text, honest-wording checks, navigation and route checks.
- Browser tests on a private stack (own database `lab_lx_e2e`, API on 3296, web on 5296): `npx playwright test -c playwright.lx.config.ts`. Specs: `lx-facility`, `lx-network`, `lx-critical`, `lx-devices`, `lx-intake`. Each includes EN and AR, light and dark, 360 and 1280 px, axe (serious and critical = 0) and a no-horizontal-scroll check.
- `lx-misc` also covers KPI, storefront (settings, preview, public booking, staff confirmation), inbox (mock), revocation (two signatories), specimen exceptions, multi-branch report and schedules, audits, management review and evidence coverage. Stock safety is covered only by empty states and form validation (no stock items are created in the browser spec).

### Needs from people

See `NEEDS_HUMAN.md` (NH-LB-067): native Arabic review of the new strings; counsel and QA for the verification documents and Egyptian rules; real analyzer validation; who is on call and the outage procedure text; WhatsApp Business setup.

---

## Nurse-collected samples (KLORD05, KNLAB01, KLORD02, KLCRIT02)

_Former file: `Docs/PRODUCT_AREAS.md`_

Kiorly Nurse is an **edition of Kiorly Clinic** (ADR-031): there is no `kiorly-nurse` repository, client or endpoint set. A nurse visit that records a lab order and collects a sample hands it to Kiorly Lab through the same Clinic -> Kiorly -> Lab path as KCV204.

### Flow
1. **Nurse side (Kiorly Clinic, NURSE edition; Pro+)**: visit record -> lab order -> sample collection (tube labels, collection time, temperature, two verified identifiers) -> hand-over. The Clinic emits `LabOrderPlaced` (kiorly-contracts 1.6.0; carries ids, `consentToken` = the patient's LAB_RESULTS record-share grant, ordered items, `preferredLabId` and, since 1.6.0, the ratified optional Nurse fields `originEdition: "NURSE"`, `prescriberName`, `identifiersChecked`, `patient` (minimum demographics) and `nurseCollection`). Implemented in clinics-management (`apps/api/src/nurse/lab-sample.service.ts`, `Docs/NURSE_EDITION.md`).
2. **Kiorly** relays it to the lab with a second registration holding the lab's `KIORLY_NURSE` integration client (HMAC, same scheme as Kiorly bookings; Kiorly `src/lab/nurse-lab-relay.service.ts`): `POST /api/v1/integration/v1/orders`. `src/integration/nurse-handoff.ts` (`labOrderPlacedToInbound`) is the reference mapping and is exercised by the tests, which also validate the result against the ratified contract schema: `orderId -> sourceRef`, `patientRef -> patient.externalId`, `patient -> patient`, `items[].code -> testCodes`, `consentToken -> nurseCollection.consentToken`, `nurseCollection`, `identifiersChecked`, `preferredLabId -> labId`, `orderingClinicianId` + `prescriberName -> referringDoctor`.
3. **Lab ingest** (`OrdersService.create`, source `KIORLY_NURSE`, idempotent on `(org, source, sourceRef)`): refuses without a consent token (400/422 `CONSENT_REQUIRED`), without two identifiers (422 `TWO_IDENTIFIERS_REQUIRED`), with a future collection time (422 `COLLECTED_IN_FUTURE`) or a hand-over outside collection..now (422 `HANDOVER_TIME_INVALID`), with samples that do not match the ordered tests (422 `SAMPLE_MISSING_FOR_TEST`, `SAMPLE_UNMATCHED`, `SAMPLE_DUPLICATE_GROUP`) and for duplicate tube labels (409 `ACCESSION_DUPLICATE`, the whole ingest rolls back).
4. **Chain of custody starts at the nurse's collection time**: one specimen per (type, container) group, `barcode = the nurse's tube label` (so the physical label is what the lab scans at receipt), `accessionNumber = lab-generated`, status `COLLECTED` (or `IN_TRANSIT` when a hand-over time is given); custody `COLLECTED` at `collectedAt` (actor `nurse:<collectorRef>`, with temperature), then `TRANSPORT_STARTED` at hand-over. The order is `COLLECTED` and no home address ever reaches the lab.
5. **Receipt**: the usual `POST /specimens/:id/receive` with the scanned label; a wrong scan is blocked and recorded (`LABEL_MISMATCH_BLOCKED`); `RECEIVED` records the transit time since the nurse's collection and sets `NurseCollection.receivedAt`. Rejection creates a re-collection specimen as for any order (re-collection happens in the lab).
6. **Release (KLCRIT02)**: consent channels default to `KIORLY_NURSE_IMPORT` (+ whatever the relay sent); the report can be released on that channel only if consented (`CONSENT_REQUIRED` otherwise); the nurse fetches it with `GET /integration/v1/reports/:id/pdf` (403 until released on its channel; a Kiorly vault client cannot fetch it). The `LabResultReleased` contract channel for the Nurse edition is `KIORLY_CLINIC`.
7. **Custody view for the nurse**: `GET /integration/v1/orders/:sourceRef/custody` (nurse / clinic clients, own orders): event type, time, temperature, `by: NURSE | LAB`; no names, no PHI.

### Data and privacy
`NurseCollection` stores visit reference, collector reference (never a phone or national id), times, temperature and **only the SHA-256 of the consent token**. Audit rows carry ids/counts only. `LabOrderCreated` / `LabOrderStatusChanged` go to Kiorly with `source: "KIORLY_CLINIC"` (contract enum) and the ratified optional `originEdition: "NURSE"` (contracts 1.6.0). Kiorly relays them (with this custody read) to the nurse's clinic as status pushes.

### Contract status (ratified in kiorly-contracts 1.6.0)
`nurseCollection`, `identifiersChecked` (>= 2 distinct kinds from `fullName | dateOfBirth | phone | nationalId | externalId`; `fullName` is accepted for nurse intake only and is the one lab-side vocabulary extension), `collection.districtId`, the `KIORLY_NURSE` client source (`x-client-sources`), the `LabOrderCustody` read and the optional `originEdition` on the Lab events are in `kiorly-lab.v1.openapi.json` 0.3.0 / the event schemas. The inbound order stays strict (`additionalProperties: false`) except for those fields; `test/nurse-samples.e2e.test.ts` checks both the relay body and the lab's own validator against the contract schema. Dev client `kl_dev_nurse / dev_nurse_secret_change_me` is created by `npm run db:seed` (local only).

### Open items (NH-LB-034)
- Consent token verification against Kiorly (token still valid / not revoked) is mocked: the Lab checks presence and stores the hash. Kiorly checks local revocation for linked patients and the clinic mints the token; real verification is a provider go-live item.
- Specimen stability/transit limits are clinical: the Lab records the transit minutes but does not auto-reject (pathologist decision).
- Tube-label format: 3-40 printable ASCII characters, unique per lab (now part of the contract pattern).
- Production needs a `KIORLY_NURSE` integration client per lab tenant that accepts nurse samples (lab owner: `POST /integration-clients {"source":"KIORLY_NURSE"}`), registered in Kiorly as partner kind `lab_nurse`.

---

## Patient identity (Kiorly Lab)

_Former file: `Docs/PRODUCT_AREAS.md`_

Uses `@kiorly/patient-identity` 0.1.1 (vendored under `vendor/`, dependency of `apps/api`). `PatientRef` stays the per-organisation registry; the shared engine decides who may be treated as the same person. Code: `apps/api/src/modules/orders/patient-identity.ts` and `patients.service.ts`.

### Reuse rule (never attach on phone or name alone)
`PatientsService.upsert` is the only place a `PatientRef` is created from an inbound order (walk-in, eRx / referral order, home collection) or from `POST /patients`. An existing record is reused only when:
1. `externalId` is equal, or
2. the national-id hash (the existing `hashNationalId`) is equal and date of birth / sex do not conflict, or
3. the phone is equal AND the full name agrees (two or more tokens, same script, every token equal after engine normalisation) with no date-of-birth / sex / national-id conflict.

Otherwise a new record is created and, if the phone matched someone else, the audit row `SHARED_PHONE_NEW_RECORD` is written (ids only). The earlier rule "same phone + same date of birth" is gone: twins and household members share both.

### Endpoint
`POST /api/v1/patients/identity/match` (permission `patients.read`, flag `lab.module`), body `{ name?, phone?, nationalId?, dateOfBirth?, sex?, mrn?, externalId?, nationality?, workflow? }`. Candidates come from organisation scoped queries (phone variants, national-id hash, MRN, external id, first-name prefix; at most 50; new index `PatientRef(orgId, fullName)`) and are ranked with `rankCandidates`. Response: `outcome` (`VERIFIED_EXISTING | POSSIBLE_MATCH | CONFLICT | NO_MATCH | INSUFFICIENT_INFO`), `candidates[]` with `reasons` (no values) and masked name, phone and national id, and the `completeness` of the query under the lab policy. Audit `patient.identity_match` (counts only).

### National ID
Egyptian National ID is validated with the EG adapter on `POST /patients` and on order intake with an inline patient (invalid: 400 `NATIONAL_ID_INVALID`; Arabic digits accepted and normalised). Stored as before (hash + last 4). A stated non-Egyptian `nationality` is not format checked (the field may hold another document). Format validation is not government verification.

### Migration
`apps/api/prisma/migrations/20270407090000_patient_identity_name_index`: `CREATE INDEX "PatientRef_orgId_fullName_idx"`. No data change.

### Web
The new-patient dialog (`features/patients/PatientsPage.tsx`) shows a debounced "Possible existing patients" panel (`components/PossibleExistingPatients.tsx`; strings under `pat.pe.*`, EN/AR, RTL, theme tokens). Error code text `errors.NATIONAL_ID_INVALID`.

### Match panel on the order and intake screens
The inline-patient screens now show the same "Possible existing patients" panel as the patients page: the new-order page (`features/orders/NewOrderPage.tsx`, with "Open record" selecting the existing patient for the order) and the electronic-order accept form (`features/lx/IntakePage.tsx`). Nothing is attached automatically: staff pick the existing record or continue with a new one.

### Duplicates screen scored by the matcher
`GET /patient-registry/duplicates` (permission `patients.merge`) no longer groups on phone + date of birth. `modules/registry/duplicates-scored.ts` scores pairs with the shared matcher inside blocks (national-id hash, phone, date of birth): an equal national-id hash is certain (score 1), two different hashes are never proposed, and otherwise only `POSSIBLE_MATCH` or better is. A shared phone alone, twins and siblings are not proposed. Each cluster returns `score`, `outcome`, legacy `reasons` (NATIONAL_ID, PHONE_DOB, NAME_DOB, derived) and `pairs[]` with the engine's `reasons` (attribute and result only, no values). The screen shows the percentage and the per-attribute agree / differ marks. Merging stays a supervisor action and the merge endpoint still refuses two different national ids. Blocks larger than 400 records are skipped (they carry no signal).

### Kiorly Passport scan (provider side, 30 Nov 2026)
Code: `apps/api/src/modules/orders/kiorly-passport.client.ts` (adapter), `passport-scan.service.ts`; routes in `orders.controller.ts`; web `components/PassportScanPanel.tsx`, `lib/kiorly-passport-scan.ts`.
- **Mode** `KIORLY_PASSPORT_MODE=mock|real` (default `mock`). Mock runs the same code path with no network: token `kxhp1.mock.<scenario>.<person>_<nonce>`; scenarios `approve`, `partial` (name and date of birth only), `granted`, `deny`, `expire`, `revoke`, and the refusals `invalid`, `expired`, `replayed`, `revoked_token`, `wrong_scope`, `grant_required`, `disabled`, `not_configured`, `rate`. Single use per process; the mock pseudonym differs per organisation and another organisation's approval id is 404. Real mode signs like every other Kiorly to Kiorly call (`signKiorlyRequest`) with the tenant's `KIORLY_BOOKING` integration client key and webhook secret, to `${kiorlyBaseUrl}/api/v1/partner/passport/redeem` and `.../approvals/:id` (`providerProduct: LAB`).
- **Endpoints** (permission `patients.write`, flag `lab.module`): `POST /patients/identity/passport/redeem {token}`, `GET /patients/identity/passport/approvals/:id`, `POST /patients/identity/passport/confirm {action: LINK | CREATE, kiorlyPatientRef, patientId?, draft?}`. `GRANTED` returns only the granted fields, a `draft`, ranked `match` candidates (masked, with reasons) and `linkedPatientId`.
- **Never automatic.** Link only sets the pseudonym (no demographic edit, no merge). Create makes a NEW patient even if a reuse rule would have matched, because the staff member saw the candidates and chose it (audit `patient.passport_create`).
- **Where the ref lives:** new nullable `PatientRef.kiorlyPassportRef` (unique per tenant; migration `20270415090000_passport_scan`), not `externalId` (the Kiorly / Kiorly order identity). The matcher sees it as external id system `kiorly-passport`.
- **Errors** (localized EN/AR): `PASSPORT_TOKEN_INVALID | _EXPIRED | _REPLAYED | _REVOKED`, `PASSPORT_WRONG_SCOPE`, `PASSPORT_GRANT_REQUIRED`, `PASSPORT_DISABLED`, `PASSPORT_NOT_AVAILABLE`, `PASSPORT_UNREACHABLE`, `PASSPORT_NOT_CONNECTED`, `PASSPORT_REF_ALREADY_LINKED`, `PATIENT_LINKED_TO_OTHER_PASSPORT`. Audit rows hold codes and counts only.

### Gaps
- Real mode is covered by a stubbed-fetch unit test only; it has not been run against a live Kiorly (needs `KIORLY_PASSPORT_MODE=real`, a registered LAB partner, `HEALTH_PASSPORT_KEYS` and the flag on Kiorly).
- The phlebotomy app and the reception booking form do not have the panel (they do not create patients).
- `PatientRef.phone` is stored as typed, so lookups use phone variants; a backfill to E.164 would allow one indexed value.
- Thresholds are the engine's uncalibrated defaults; the duplicates screen reads at most 5,000 active patients.

---

## Reference tests (LOINC) in Kiorly Lab (ADR-063)

_Former file: `Docs/PRODUCT_AREAS.md`_

The Test catalogue has a **Reference tests** tab, the default view for every lab: a **read-only** mirror of the LOINC based list the Kiorly platform holds. **No LOINC data ships with this code.** Until a super admin imports the LOINC table (the founder downloads it from loinc.org) and a second super admin approves it, the tab says the list has not been loaded and the lab works with its own tests.

### LOINC licence duties (built)
The required notice (verbatim from the licence, `LOINC_REQUIRED_NOTICE` in `@kiorly/contracts`) and the LOINC release number are shown above the list at all times, even before any data; every code is shown with its LOINC code and name; a code with a third-party copyright notice shows it in the list and in the adopt dialog; the platform export carries the notice in its header. Deprecated codes are kept but hidden by default and cannot be adopted.

### What a lab can do
- Browse and search (Arabic aware: test name, Arabic name, component, LOINC code), filter by LOINC class, specimen system, "in my catalogue", show deprecated.
- **Adopt**: creates the lab's own `TestDefinition` with the LOINC code stored beside the lab's own code (`loincCode`, `referenceItemId`, `referenceVersionAtAdoption`). The lab sets its **own code, price, specimen, turnaround, section** (suggested from the LOINC class, confirmed by the lab) and the **unit** of the result field; the Arabic name is a draft from the list that the lab can change. One result field (analyte) with the same code is created, or existing analytes can be linked (API `analyteCodes`). **No reference interval, result, price or stock is ever copied or invented.**
- The LOINC code of an adopted test is locked (`LOINC_LOCKED`); everything else of the lab's test stays editable.
- **Own tests**: a lab may type a LOINC code on its own test (check digit validated; it links nothing). `GET suggest?testId=` ranks list entries by name and specimen, and a person links one (`POST link`); the link stores only the standard's identity.
- **The list changed**: a lab's test whose LOINC entry was updated, deprecated or withdrawn is flagged; "Mark as seen" moves only the recorded version.

### Sync
Same design as the Pharmacy: `ReferenceSyncService` pulls `.../LAB_LOINC/snapshot` every 15 minutes and on "Update now" with the control-plane product key when the product has one, otherwise with the Lab's DEDICATED feed credential (`KIORLY_REFERENCE_FEED_CLIENT_KEY/SECRET`, its own pair, never the plan-price pair, no fallback); the address is `KIORLY_REFERENCE_FEED_URL` (set by the registry), verifies signature and schema, applies in ONE transaction into the tenant-agnostic mirror `ReferenceLabTest`, keeps the previous version on any failure. A database trigger refuses every write that is not the sync's own transaction.

### API (`/api/v1/catalogue/reference`)
`GET status|facets|tests|tests/:itemKey|suggest|changes`, `POST tests/:itemKey/adopt`, `POST sync`, `POST link`, `POST changes/:testId/acknowledge`. `catalogue.read` / `catalogue.write` (and the `lab.module` flag for writes). `PUT /catalogue/tests/:id` accepts an optional `loincCode`.

### Data (migration `20270320090000_reference_tests_mirror`, additive)
`TestDefinition` gains `loincCode`, `referenceItemId`, `referenceVersionAtAdoption`; `Analyte` gains `loincCode`, `referenceItemId` (all nullable); new tables `ReferenceCatalogueState`, `ReferenceLabTest`; extension `pg_trgm` is created if missing (a trusted extension on PostgreSQL 13+: the database owner may create it).

### Tests
`test/reference-tests.e2e.test.ts` (private database, fake signed feed, TEST data only), web logic unit tests, Playwright `apps/web/e2e/reference-tests.spec.ts`.

---

## Report verification v2 (ADR-064)

_Former file: `Docs/PRODUCT_AREAS.md`_

What a person holding a lab report can check, and what the platform will and will not claim.

### The three things on a report
| On the report | What it is | Public? |
|---|---|---|
| Report id (`rep_...`) | internal id, printed for the lab's own lookups | not accepted by the new routes; the old route still answers (see Legacy) |
| QR code | `https://<lab host>/verify/<ref>`; `ref` is 24 random base64url characters (144 bits), unrelated to any id, carries no data | yes |
| Verification code | `XXXX-XXXX-XXXX-XXXX` (16 Crockford base32 characters, 80 bits), printed under the report id, for people who cannot scan | yes |

### Public API (no auth, throttled, `Cache-Control: no-store`)
| Route | Purpose |
|---|---|
| `GET /api/v1/public/verify/ref/:ref` | `ref` or the typed code (any case, dashes and spaces ignored). Returns `status` (`VALID`, `SUPERSEDED`, `REVOKED`, `INTEGRITY_FAILED`), `valid`, `superseded`, `latestVersion`, `version`, `lab`, `signedAt`, `revokedAt`, `assurance`, `integrity`, `notALegalSignature: true`. Never patient, order or result data, never the hash. |
| `POST /api/v1/public/verify/ref/:ref/document` `{sha256}` | Same fields plus `documentMatches`. The page hashes the PDF in the browser (Web Crypto); the file is never uploaded. |
| `GET /api/v1/public/verify/:reportId` | Legacy route for QR codes printed before this change. Same status fields plus `legacy: true` when the version has no verification record. |

An unknown, malformed or wrong-length reference answers the same `404 VERIFICATION_NOT_FOUND`. Throttle: 30 requests per minute per caller address by default (`REPORT_VERIFY_RATE_PER_MINUTE`), counted in Postgres, then `429`.

### Staff API
`GET /reports/:id/verification` (ref, code, URL, assurance; `reports.read`), `POST /reports/:id/revoke {reason}` (authorised signatory with a licence number, `reports.sign`; reason 10 to 500 characters).

### Assurance levels (never upgraded after the fact)
| Level | Meaning |
|---|---|
| `PLATFORM_ATTESTED` | HMAC-SHA256 over `kxlab-report-v1 | reportId | orgId | orderId | version | contentHash | signedAt`, written in the same transaction as the report version. Shows this platform recorded exactly this version and this document hash. |
| `HASH_ONLY` | A handle exists and the document hash can be compared, but no seal was written (no attestation key when it was signed). |
| `LEGACY_UNATTESTED` | Signed before this change. No verification record; reported as such. Nothing is back-filled. |

None of these is a legally recognised individual signature or an organisational seal, and the page says so. Legal signature providers are a per-country item (L-61, regulatory).

### Configuration
| Variable | Meaning |
|---|---|
| `REPORT_ATTESTATION_KEY` | 32 or more characters. Required in production for attested reports. **No default in production**: without it new reports are `HASH_ONLY`. A dev key is used outside production only. |
| `REPORT_ATTESTATION_KID` | Name of the current key (default `k1`). |
| `REPORT_ATTESTATION_OLD_KEYS` | `kid:key,kid:key` for retired keys. Rotate by setting a new key and a new kid and listing the old pair here; old reports keep verifying. If a retired key is dropped, those reports show `integrity: KEY_UNAVAILABLE`, never "verified". |
| `REPORT_VERIFY_RATE_PER_MINUTE` | Public throttle per address (default 30). |

The key is a secret: set it from the secrets manager at deploy time, never commit it. D-L10 (founder decision) replaces it with a KMS-held key behind the same functions.

### Revocation
Revoke is for a report that must not be relied on (wrong patient, wrong document). It sets `revokedAt` (once, never undone, enforced by a trigger), makes the public answer `REVOKED`, revokes the version's patient links, and refuses release and delivery. The signed PDF and the version stay. The reason is stored on the verification row and kept out of the public answer and the audit meta. A follow-up report goes through the normal correction workflow.

### Revocation events and maker-checker (ADR-080)
- `LabReportRevoked` is enqueued through the outbox with a closed `reasonCode` (`WRONG_PATIENT`, `WRONG_DOCUMENT`, `CLERICAL_ERROR`, `OTHER`); the free text never leaves the lab. Standalone tenants write no outbox rows.
- Default policy: with two or more active signatories a revoke is a **request** that a different authorised signatory approves (`POST /report-revocations/:id/approve`, `/decline`); with one signatory it revokes at once and records an exception flag. Setting `reportRevokeApproval` (owner or director) overrides it. `GET /report-revocations/policy` shows what applies now.

### Known limits
- Kiorly and Clinic must implement `LabReportRevoked` before a copy already released to the vault or imported by a clinic is recalled; the Lab side emits the event.
- The public host is the Lab's own (`PUBLIC_BASE_URL`); the shared `verify.kiorly.com` portal is decision D-L03.
- The verify page is covered by a Playwright spec on a private stack (`apps/web/e2e/verify.spec.ts`, config `playwright.verify.config.ts`).

---

## Recurring subscription, auto-renew and Lite (SUB-01, Lab)

_Former file: `Docs/PRODUCT_AREAS.md`_

Built and tested locally; not deployed. Mirrors Clinic's `Docs/PLANS_AND_PRICING.md` section SUB-01 (same rules, same endpoint and event names) until `@kiorly/commerce-kernel` ships (ADR-004/027), when `src/subscription/subscription-policy.ts` is replaced by the kernel.

**Rule (founder):** a paid edition renews automatically by default. Switching renewal off, or a lapse dunning cannot fix, moves the lab to the free **Lite** edition, never to lockout. Nothing is deleted.

| Topic | Behaviour |
|---|---|
| Data | `OrgSubscription` (lifecycle), `SubscriptionEvent` (trail + audit), `SubscriptionNotice` (owner notices; the row is the mock dev inbox), `SubscriptionInvoice` (receipt per period, unique `(orgId, periodKey)` makes renewals idempotent), `PlanPrice` (empty until prices are set). `Tenant.edition` stays the source of truth for entitlements. Migration `20270301100000_sub01_subscription`. |
| Default | `autoRenew = true`. Owner switches it off only after the confirmation (`AUTO_RENEW_CONFIRMATION_REQUIRED` carries the downgrade impact until `confirmDowngrade: true`). The plan stays until the period end. |
| Renewal | `SubscriptionService.runDaily` (SubscriptionScheduler, every 6 hours, idempotent): period end with auto-renew ON creates the invoice and charges the saved token through `BillingChargePort` (same shape as Clinic's `PaymentGateway.chargeToken`; `BILLING_MODE=mock` default, `real` refuses until wired). Failure: `PAST_DUE`, retries on day 1, 3, 7, notice `payment_failed`, `downgrade_warning` the day before, Lite after `downgradeAfterDays` (15) with reason `payment_failed`. With no catalog price the period rolls without charge and the event `renewed_without_charge` records it. |
| Auto-renew OFF | At the period end the edition becomes Lite (`auto_renew_off`). |
| Lite enforcement | Capabilities of the previous edition stay READ-ONLY (GET/HEAD) for `liteReadOnlyGraceDays` (30), writes answer 402 `ENTITLEMENT_REQUIRED`; after the grace the capability needs an upgrade. Existing staff and labs are never removed. Lab has NO user or lab limits yet (LG-SUB-6), so none are enforced. |
| Reminders | `renewal_reminder` / `renewal_off_reminder` / `payment_method_missing` at 7, 3, 1 days, tightest due offset only, once per period, `notBefore` outside quiet hours 21:00 to 08:00 Cairo. Account-holder transactional notices; the e-mail/WhatsApp sender is a provider go-live task (mock). |
| Reactivate | `POST /subscription/reactivate` (owner): previous edition by default; needs an active price (else `NO_ACTIVE_PRICE`, "price to be confirmed"). |
| Card | `PUT /subscription/payment-method` accepts a provider token reference and last4 only; a card number is refused (`PAN_NOT_ACCEPTED`). The page adds a MOCK card until the hosted PSP session exists. |
| API | `GET /subscription`, `/plans`, `/downgrade-impact`, `/invoices`, `/notices`; `POST /auto-renew`, `/reactivate`; `PUT /payment-method`. Reads and changes need `settings.manage`; changes also need the OWNER role. |
| Web | `/plan` (nav, Plan and subscription): current plan, usage, renewal date, auto-renew switch and confirmation, comparison table from the kernel plans, payment method, invoices. EN/AR RTL, dark, 320 and 1440, axe clean. |

### Plan prices (LG-SUB-1, 28 Nov 2026)
`PlanPrice` is the single source of truth for what an edition costs: effective-dated, versioned per edition, market and billing interval (monthly, annual), append-only (trigger: only `validTo` of an open row may be set), **empty until a price is published; nothing is seeded**. It is managed from the Kiorly admin (Kiorly console `/kiorly-plans`) over a signed, platform-level route: `/api/v1/integration/v1/plans` (list) and `/api/v1/integration/v1/plans/prices` (`preview: true`, or publish an approved proposal). Maker-checker is in the Kiorly platform (ops or a super admin proposes, a different super admin approves); this product also refuses a publish without the approval record or with the proposer as actor, refuses a start at or before the newest version (409 `PRICE_NOT_AFTER_LATEST`), and is idempotent per proposal. Credential: `KIORLY_PLANS_ADMIN_CLIENT_KEY` and `KIORLY_PLANS_ADMIN_CLIENT_SECRET` (secret at least 24 characters, the secret bag); unset means the route does not exist (404). Billing consequence: as soon as a price for the edition and the organisation's market is in force, renewals charge it through the billing port; Lite is the free edition and is never charged. Tests: `test/plan-prices.e2e.test.ts`, `src/plan-prices/plan-price-logic.node.test.ts`.

### Not built here (honest gaps)
- Platform super admin force and the maker-checker config catalog live in Kiorly's control plane (`SubscriptionService.forceAutoRenew` exists and is audited, no endpoint calls it yet); defaults come from code and `SUBSCRIPTION_POLICY_JSON` (LG-SUB-7).
- Platform subscriptions list, MRR and churn views are Kiorly ops work (Clinic has them).
- Proration: there is no mid-period plan change in Lab; upgrade starts a new period today (rules NEEDS_HUMAN, LG-SUB-3).
- Real PSP charge, hosted card capture, notice delivery: go-live (LG-SUB-5).

### Tests
`src/subscription/subscription-policy.node.test.ts`, `test/subscription.e2e.test.ts` (default, renew once under 8 concurrent runs, failure to Lite, cancel to Lite with read-only grace, reactivate, roles, force, reminders and quiet hours, PAN refused), web `subscription.node.test.ts`, Playwright `apps/web/e2e/subscription.spec.ts`.
