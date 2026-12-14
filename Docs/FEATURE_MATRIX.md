# Feature matrix: standalone LIS checklist

Status key: **Done** = implemented end to end (API + web + tests + seed data) and exercised by an automated test · **Done (mock)** = the provider side is a mock adapter by founder decision (`MODE=mock`), the code path is real · **Not possible** = could not be built, with the reason.
API = `apps/api/src/modules/...`, web = `apps/web/src/features/...`, tests in `apps/api/test/*.e2e.test.ts` (integration, real DB) and `apps/api/src/**/*.node.test.ts` (unit). Counts at the last run: API unit 105 + API e2e 143 + web 6 + Playwright 2 specs.

## 1. Patients, referrers
| Item | Status | Files | Tests |
|---|---|---|---|
| Patient registry independent of Kiorly (demographics, national ID hashed, MRN, search) | Done | `registry/patient-registry.service.ts`, `orders/patients.service.ts`; web `patients/PatientsPage.tsx` | `registry.e2e` (create/search/update/audit, same national ID = same person) |
| History of results + cumulative trend per analyte with charts | Done | `patient-registry.service.ts` (`history`, `trends`), `registry/cumulative-pdf.ts`; web `PatientProfilePage.tsx`, `components/charts.tsx` | `registry.e2e` (trend/delta), `reporting.e2e` (cumulative PDF) |
| Merge duplicates | Done | `registry/duplicates.ts`, `merge()` | `duplicates.node.test`, `registry.e2e` (detect, merge, hidden source, audit) |
| Consent (append-only history per kind) | Done | `PatientConsent` + DB trigger; `addConsent` | `registry.e2e` |
| Referring doctors/clinics directory | Done | `registry/referrers.service.ts`; web `ReferrersPage.tsx` | `registry.e2e` |
| Result delivery preferences per referrer (auto-send on release) | Done (mock) | `referrers.service`, `release/delivery.service.ts` (`autoDeliverToReferrer`) | `reporting.e2e` (auto-delivery, consent gate) |
| Commission and credit accounts (accrual on invoice, reversal on void, payout, credit limit) | Done | `referrers.service` (append-only `ReferrerLedgerEntry`), `business/billing.service.ts` hook | `registry.e2e` |
| Doctor portal | Done | `referrers.service` portal methods, `registry.controller` public routes; web `portal/DoctorPortalPage.tsx` | `registry.e2e` (consent + release gate, revoke) |

## 2. Order entry
| Item | Status | Files | Tests |
|---|---|---|---|
| Walk-in / referred / home / package / STAT / fasting | Done (existing + extended) | `orders/*`, `reception/*`; web `NewOrderPage.tsx` | `golden-flow`, `home-collection`, `reception.e2e` |
| Clinical info + ICD-10 hints (suggested tests) | Done | `reception/icd.ts`, `LabOrder.clinicalInfo/icdCodes` | `slots.node.test`, `reception.e2e` |
| Order edit / add-remove tests / cancel with audit and revisions | Done | `reception/order-edit.service.ts`, `OrderRevision`, `orders.service.cancel`; web `OrderExtras.tsx` | `reception.e2e` (revisions, invoice lock, no PHI in audit) |
| Barcode / label printing 1D and 2D (Code 128, QR, ZPL) | Done | `specimens/qr.ts`, `specimens.service.label/orderLabels` | `qr.node.test` (decoded by Apple's Vision QR detector during development), `reception.e2e` |
| Appointments / collection slots with capacity | Done | `reception/appointments.service.ts`, `slots.ts`; web `ReceptionPage.tsx` | `slots.node.test`, `reception.e2e` |
| Queue / token display for reception | Done | `reception/queue.service.ts`; web `ReceptionPage.tsx`, `QueueBoardPage.tsx` | `reception.e2e` (STAT lane, state machine, names hidden on the board) |

## 3. Pre-analytics
| Item | Status | Files | Tests |
|---|---|---|---|
| Accessioning, custody | Done (existing) | `specimens/*` | `golden-flow`, `specimens.node.test` |
| Rejection with reasons, recollection requests | Done | `specimens.service.reject`, `preanalytics/recollections.service.ts`; 5 new reasons | `preanalytics.e2e` |
| Aliquoting / splitting by volume | Done | `specimens.service.aliquot` (`volumeMl`) | `preanalytics.e2e` |
| Storage racks/freezers location tracking | Done | `preanalytics/storage.service.ts`, `storage-grid.ts` (unique active slot index); web `StoragePage.tsx` | `storage-grid.node.test`, `preanalytics.e2e` |
| Retention and disposal | Done | `RetentionRule`, `disposalDue`, `disposeBulk` | `preanalytics.e2e` |
| Transport manifests (branches / send-outs) and courier tracking | Done | `preanalytics/manifests.service.ts`, public `/public/track/:ref` | `preanalytics.e2e` |

## 4. Analytics
| Item | Status | Files | Tests |
|---|---|---|---|
| Worklists by section / instrument / priority | Done | `results.service.worklist`, `Instrument.sections`, `TestDefinition.section`; web `WorklistPage.tsx` | `analytics.e2e` |
| Manual + instrument entry, analyzer interface (HL7/ASTM + simulator) | Done (existing) | `analyzers/*` | `parsers.node.test`, `analysis.e2e` |
| Calculated / derived tests (formula language, QC inherited from inputs) | Done | `analysis-qc/formula.ts`, `results.service.recomputeDerived`, `qc-gate.ts` | `formula.node.test`, `analytics.e2e` (LDL, eGFR, QC block on an input) |
| Reference ranges by age / sex / condition | Done | `pickInterval(... conditions)`, `ReferenceInterval.condition`, `PatientRef.conditions` | `common.node.test`, `analytics.e2e` (pregnancy TSH) |
| Delta checks (percent, absolute, look-back window) and auto-verification | Done | `results.service.persistIn`, `AutoVerificationRule` | `analytics.e2e`, `analysis.e2e` |
| Repeat / rerun and dilution | Done | `results.service.rerun`, `RerunRequest` | `analytics.e2e` |
| Multi-component panels | Done | `TestAnalyte`; 28 panels in the seed | `analytics.e2e`, seed |
| Microbiology (culture and sensitivity, organisms, panels, selective reporting, critical positive blood culture) | Done | `microbiology/*`; web `MicrobiologyPage.tsx` | `summary.node.test`, `analytics.e2e` |
| Histopathology / cytology basic reporting (grossing, reporting, sign-out, addenda) | Done | `histopathology/*` | `histopathology.node.test`, `analytics.e2e` |
| Semi-quantitative and text results | Done | `Analyte.valueType/allowedValues/normalValues` | `analytics.e2e` |
| Amendments / corrected reports with versions | Done | `results.service.correct/amendments`, `reports.service.sign` | `analytics.e2e`, `analysis.e2e` |

## 5. QC and quality
| Item | Status | Files | Tests |
|---|---|---|---|
| Levey-Jennings, Westgard rules | Done (existing) | `analysis-qc/westgard.ts`; web `LeveyJenningsChart.tsx` | `westgard.node.test`, `analysis.e2e` |
| QC lot management (expiry, retire, statistics) | Done | `quality/quality.service` (`lots`, `statistics`), `qc.service` (retired lots refuse runs) | `quality-math.node.test`, `quality.e2e` |
| Calibration records | Done | `calibrate` (failed -> NCR) | `quality.e2e` |
| Proficiency testing / EQA (z-score, unacceptable -> NCR) | Done | `recordEqa`, `quality-math.ts` | `quality.e2e` |
| Instrument maintenance schedule + logs | Done | `createSchedule`, `logMaintenance` | `quality.e2e` |
| Non-conformance / CAPA | Done | `raiseNcr`, `advanceNcr`, `addCapa`, `verifyCapa` (verifier differs from owner) | `quality.e2e` |
| Document control (light) and SOP library with acknowledgements | Done | `createDocument`, version workflow (author cannot approve), `acknowledge` | `quality.e2e` |
| Audit trail and viewer | Done | `AuditLog` (append-only), `GET /audit-logs` filters; web `SettingsExtras.tsx` `AuditViewer` | `tenancy-rbac.e2e`, `admin-analytics.e2e` |

## 6. Inventory
| Item | Status | Files | Tests |
|---|---|---|---|
| Reagents and consumables with lots / expiry | Done | `inventory/inventory.service.ts`; web `InventoryPage.tsx` | `stock-math.node.test`, `inventory.e2e` |
| Consumption rules per test (automatic FEFO deduction per run and rerun, shortfall never blocks results) | Done | `consumeForRun`, hook in `results.service.persistIn` | `inventory.e2e` |
| Reorder levels, suppliers, POs, goods receipt (weighted average cost) | Done | `reorderSuggestions`, `createPo`, `receive` | `inventory.e2e` |
| Stock counts and adjustments (append-only ledger) | Done | `startCount/completeCount`, `adjust`, `StockMovement` trigger | `inventory.e2e` |
| Cost per test (theoretical and actual) | Done | `costPerTest` | `inventory.e2e` |

## 7. Reporting and release
| Item | Status | Files | Tests |
|---|---|---|---|
| Sign-off (pathologist), consent-checked release, critical value acknowledgement + escalation, secure link/QR | Done (existing) | `release/*`, `critical/*` | `golden-flow`, `safety-stop-ship.e2e` |
| Report templates per lab (bilingual AR/EN, branding, logo, QR, PDF) | Done | `release/templates.service.ts`, `report-pdf.ts`; web `SettingsExtras.tsx` `TemplatesTab` | `report-pdf.node.test`, `reporting.e2e` (signed report immutable) |
| Cumulative reports | Done | `registry/cumulative-pdf.ts` | `reporting.e2e` |
| Delivery via email / WhatsApp / SMS | Done (mock) | `release/delivery.service.ts` (mock messaging adapter, consent-checked, links only) | `reporting.e2e` |
| Doctor portal view | Done | see section 1 | `registry.e2e` |
| QR verification page | Done (v2, ADR-064) | `reports.service` (`verifyByRef`, `checkDocument`, `revoke`), `report-verification.ts`, web `/verify/:id`; see `PRODUCT_AREAS.md` | `report-verification.e2e` (10), `report-verification.node.test` (4), `reporting.e2e` |

## 8. Billing and finance
| Item | Status | Files | Tests |
|---|---|---|---|
| Price lists, invoices, payments, partial payments, cash close | Done (existing, extended) | `business/billing.service.ts` | `billing.e2e`, `finance.e2e` |
| Insurance / B2B contract pricing (discount, payer share) | Done | `B2bAccount.kind/discountPercent/coveragePercent`, `invoiceOrder` | `finance.e2e` |
| Discounts (approval threshold, allocation to lines) | Done | `allocateDiscount`, `DISCOUNT_NEEDS_APPROVAL` | `aging.node.test`, `finance.e2e` |
| Payer settlements (transfer / cheque, BANK ledger account) | Done | `pay(... payer)` | `finance.e2e` |
| Refunds (partial, cumulative) | Done | `refund`, `Refund` (append-only) | `finance.e2e` |
| Referrer commissions | Done | section 1; `finance.commissions` | `registry.e2e`, `finance.e2e` |
| Receivables aging | Done | `business/finance.service.ts`, `aging.ts`; web `FinancePage.tsx` | `aging.node.test`, `finance.e2e` |
| Expenses (drawer expenses net the cash close) | Done | `finance.service` | `finance.e2e` |
| Send-out costs | Done (existing) | `insights.service` | `billing.e2e` |
| VAT as lines only | Done | invoice VAT columns | `billing.e2e`, `no-tax-authority.node.test` |
| CSV / PDF exports | Done | `exports.service.ts` (11 kinds), `common/table-pdf.ts` | `billing.e2e`, `finance.e2e` |

## 9. Admin and analytics
| Item | Status | Files | Tests |
|---|---|---|---|
| Staff, roles / permissions matrix (receptionist, phlebotomist, technician, supervisor, pathologist, finance, admin) | Done | `auth/rbac.ts` (9 roles), `GET /rbac`; web Settings | `tenancy-rbac.e2e`, `admin-analytics.e2e` |
| Branches / sections, settings (report header/footer, units, languages) | Done | `admin.service` (`updateLab`, `defaultLocale`), `catalogue-import.service.units`, templates | `admin-analytics.e2e` |
| Import of the test catalogue from CSV | Done | `catalogue/catalogue-import.service.ts`, `common/csv.ts`; web Settings > Import | `csv.node.test`, `admin-analytics.e2e` |
| TAT dashboards, workload, revenue per test / referrer / branch, positivity and volume statistics | Done | `analytics/reports.service.ts` | `stats.node.test`, `admin-analytics.e2e` |
| At least 15 report types | Done: 22 | `analytics/reports.service.ts` (volume, sources, top tests, TAT by section, TAT breaches, workload by staff and by instrument, demographics, abnormal rate, critical values, rejection rate, QC failures, microbiology positivity, revenue by test / referrer / branch / payer, collections by method, receivables aging, expenses, commissions, reagent consumption) | `admin-analytics.e2e` runs every report as JSON, CSV and PDF |

## 10. Integration stays optional
| Item | Status | Files | Tests |
|---|---|---|---|
| Standalone mode first-class, integrated optional behind a setting | Done | `Tenant.integrationMode`, `outbox.service.ts`, `integration-auth.service.ts`; web Settings > Operating mode | `admin-analytics.e2e` (standalone refuses partners, produces no outbox rows, full flow works; integrated unchanged), `integration.e2e`, `nurse-samples.e2e` |
| Orders in / results out / nurse-collected samples (KNLAB01) | Done (existing, unchanged when integrated) | `integration/*` | `integration.e2e`, `nurse-samples.e2e` |
| Documented standalone vs integrated | Done | `Docs/README.md`, `Docs/OPERATIONS.md` | `npm run docs:check` |

## Not possible / out of scope (and why)
- **CLSI / EUCAST antimicrobial breakpoints and automatic S/I/R interpretation**: licensed material. The bench enters S/I/R from its own tables (`NEEDS_HUMAN`).
- **Full ICD-10 / SNOMED**: licensed/large; a small synthetic hint list is shipped for typeahead and test suggestions only.
- **Real email / WhatsApp / SMS / PSP providers and real label printers**: mock adapters by founder decision (go-live pass; ZPL is generated for printers but no printer driver is wired).
- **Live analyzer hardware**: HL7/ASTM parsing, file import and the simulator are real code paths; no device was available.
- **Date back-shifting in the seed** needs a superuser (`session_replication_role`); on a restricted role the seed still completes with current dates.

## 11. Laboratory programme additions (stage 2, 30 Nov 2026)
Status key as above; "API only" = routes, rules and tests existed at the end of the API stage; since then every one of them also has a staff screen (see the last row and `PRODUCT_AREAS.md`). Detail and switches: `PRODUCT_AREAS.md`.
| Item | Status | Files | Tests |
|---|---|---|---|
| Report revocation event, maker-checker, structured results to vault | Done (API; vault side elsewhere) | `release/reports.service.ts`, `release/revoke-policy.ts` | `report-revocation.e2e`, `revoke-policy.node` |
| `/verify` page in a real browser | Done | `web/e2e/verify.spec.ts` | 14 Playwright tests, private stack |
| Gateway credential, message dedupe, unmatched queue, device registry | Done (API only; no real instrument) | `analyzers/gateway.service.ts`, `device-registry.service.ts` | `gateway-hardening.e2e` |
| Payment never marks a test performed; storefront and standalone orders never commissionable | Done | tests only | `payment-clinical-separation.e2e`, `storefront-inbox.e2e` |
| ENTERED_IN_ERROR, analytical measuring range, instrument intervals | Done (API only) | `analysis-qc/results.service.ts`, `common/result-status.ts` | `result-lifecycle.e2e`, `interval-instrument.node` |
| Critical fallback: on-call, manual escalation, outage record, failed delivery | Done (API only) | `critical/on-call.service.ts` | `critical-oncall.e2e`, `on-call.node` |
| Specimen exception path, global specimen id | Done (API only) | `specimens/specimen-exception.service.ts` | `specimen-exceptions.e2e` |
| Service level indicators, KPI definitions | Done; targets unvalidated | `observability/*` | `observability.e2e`, `api-stats.node` |
| Facility verification, accreditation scope, staff licence expiry | Done (API only) | `compliance/facility.service.ts` | `compliance.e2e`, `facility-state.node` |
| Country policy layer (maker-checker, versioned) | Done (API only); no rule list shipped | `compliance/policy.*` | `compliance.e2e` |
| Participation switches and mode transitions | Done (API only) | `compliance/participation.service.ts` | `compliance.e2e` (scenario N) |
| Electronic lab order intake, reflex authorisation | Done (API only) | `electronic-orders/*` | `electronic-orders.e2e` |
| Lab Network: partners, quotation, referral, return, B2B invoice, settlement, dispute | Done (API only) | `lab-network/*` | `lab-network.e2e` |
| Inventory: opened stability, recall, supplier returns, branch transfers | Done (API only) | `inventory/inventory-ext.service.ts` | `inventory-ext.e2e` |
| Quality: audits, management review, competency, accreditation evidence | Done (API only) | `quality/quality-ext.service.ts` | `quality-ext.e2e` |
| AI assist (deterministic, off by default) | Done (API only) | `ai-assist/*` | `ai-assist.e2e`, `ai-assist.eval.node` |
| Consolidated report, scheduled CSV export | Done (API only) | `consolidated/*` | `consolidated.e2e` |
| White-label storefront, public booking API | Done (API only) | `storefront/*` | `storefront-inbox.e2e` |
| Conversation inbox | Done (mock) | `inbox/*` | `storefront-inbox.e2e` |
| Laboratory Control Tower (V5): one read-only view of specimens by status, rule-based turnaround risk against each test's own target, unacknowledged critical alerts, analyzer availability and approval-only rebalancing suggestions | Done (API + minimal web snapshot; EN/AR; V5.1 reorder/quality blocks stay OFF on screen) | `control-tower/*`; `GET /control-tower` (`analytics.read`); `web/src/features/control-tower/ControlTowerPage.tsx` | `control-tower.node.test`, `control-tower.e2e.test` (CI), web `locales.node.test` |
| FINAL-017 FIN-01 billing-projection partner read (`GET /marketplace/v1/billing-subscriptions`, plans-admin HMAC): per-org OrgSubscription × PlanPrice as `contracted_authoritative`; overview remains estimated-only; null not zero when price missing | **BUILT** / **FIXTURE_TESTED** | `plan-prices/billing-projection.*` | `billing-projection.core.node.test` || Reagent reorder drafts and QC/calibration findings (V5.1, shared engines 0.24.0): `GET /control-tower/reorder-drafts` and `qualityFindings` in the Control Tower; reorder is draft only, missing evidence is a finding, never compliance | Done, OFF (`lab.reagent_reorder_drafts`, `lab.quality_findings`, launch-locked); thresholds (30-day demand window, 90-day calibration, 1-day QC) are starting proposals for a lab director | `control-tower/procurement-quality.ts` | `procurement-quality.node.test`, `control-tower.e2e.test` (CI) |
| Staff screens for all of the above (facility, policy, switches, Lab Network, critical fallback, devices, electronic order intake, revocations, specimen exceptions, KPI, storefront, inbox (mock), consolidated reports, stock safety, audits) | Done (web); Arabic machine-drafted | `web/src/features/lx/*`, `web/e2e/lx-*.spec.ts` | web unit `lx.node.test.ts`, Playwright `lx-*` on a private stack (EN/AR, light/dark, 360/1280, axe) |
