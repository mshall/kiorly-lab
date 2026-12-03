<div align="center">

<img src="Docs/assets/lab-lockup.svg" alt="Kiorly Lab by Kiorex" height="84">

# Kiorly Lab

**A complete laboratory information system (LIS) for independent labs and small chains.**
Orders, accessioning, chain of custody, analyzers, Westgard QC, authorised release, critical values, billing and 22 reports. It runs fully on its own; connecting it to Kiorex, Kiorly Clinic and Kiorly Nurse is one optional setting.

![NestJS](https://img.shields.io/badge/NestJS-12-7C3AED?logo=nestjs&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7-3730A3?logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-0369A1?logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-19%20%2B%20Vite%208-7C3AED?logo=react&logoColor=white)
![Node](https://img.shields.io/badge/node-26%20LTS-3730A3?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3730A3?logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-4-0369A1?logo=tailwindcss&logoColor=white)
![Languages](https://img.shields.io/badge/AR%20%7C%20EN-RTL-0369A1)
![Unit tests](https://img.shields.io/badge/unit%20tests-109%20passing-7C3AED)
![Mode](https://img.shields.io/badge/mode-standalone%20or%20integrated-3730A3)
![Providers](https://img.shields.io/badge/providers-mocked-E8735E)
![Tax authority](https://img.shields.io/badge/tax--authority%20reporting-never-E8735E)
![License](https://img.shields.io/badge/license-private-lightgrey)


</div>

> **Synthetic data only.** Demo logins, URLs and reset steps: [Docs/TEST_DATA.md](Docs/TEST_DATA.md) (DEV ONLY, blocked in production).
> **Demo data for manual testing** (personas, counts, click-path test scripts, role checklists): [DEMO_DATA.md](DEMO_DATA.md) (DEV ONLY).

> **Status: MVP built, standalone LIS checklist done, mock providers only.** Schema is FROZEN-v1 (engineering freeze, human approval NH-LB-023 open). Open human items: [Docs/NEEDS_HUMAN.md](Docs/NEEDS_HUMAN.md).

---

Kiorly Lab: laboratory information system with orders, specimens, analyzers and gateway, validation, reports and the Kiorex connection.

## Status and documentation (1 Dec 2026)

Kiorly Lab: the Unified Laboratory Engine (device registry, policy layer, Lab Network, electronic-order intake, report verification v2, gateway agent).

| Area | Status |
|---|---|
| Lab engine and 13 web screens (EN/AR) | **BUILT** (ADR-065) |
| Gateway agent, simulator, fixtures | **SIMULATED** and **FIXTURE_TESTED**; no real analyzer connected (`_docs/lab/PRODUCT_AREAS.md`) |
| Report verification v2 (ADR-064) | **BUILT**; HMAC attestation is not a legal signature |
| FHIR R4 export, procurement, chain accounting | **BUILT**, flags **OFF**, no certification claimed |
| Dr Ahmed gate rollout | **NOT APPLIED** (`_docs/lab/LAB_STATUS.md`) |
| Bank reconciliation (E32) | **BUILT**: CSV statement import (idempotent), auto and manual match to non-cash payments, ignore with a reason, close prepared by one person and approved by another; permissions `finance.reconcile` and `finance.reconcile.approve`; moves no money, no bank feed |
| SLO per route class (E50) | **BUILT**: `GET /ops/slo` keeps its fields and adds availability and latency P95 under 500 ms per route class plus release-of-results TAT from the database; `GET /ops/slo/metrics` is Prometheus text. Process-local (this process, one hour), targets are proposals, not validated by a load test |  _Request statistics, percentiles and SLO maths are the shared `requestStats`; Lab keeps only the process instance._
| Tenant isolation sweep (E03) | **BUILT** (test): every registered route is called as a second organisation with the first one's ids (shared kit `@kiorex/engines/testkit` tenantSweep: cross-tenant, low-privilege, query/header widening, coverage guard, detector sensitivity), plus a row checksum, a pinned public-route list and the HMAC machine API; the sweep found and fixed one 500 (unknown webhook kind on the public GET handshake). No leak found |
| Ledger invariants (E31) | **BUILT** (test) and **FIXED**: parallel payments could overpay an invoice, parallel invoicing duplicated invoices, parallel refunds were not bounded; row locks added, optional `Idempotency-Key` on refunds (additive column) |  _Comparisons use the shared kit's exact decimal helpers._
| Inbound inbox and dead-letter (E46) | **BUILT**, **OFF**: electronic-order intake through the inbox with `LAB_INBOX_ELECTRONIC_ORDERS=on`; `/ops/inbox`, audited org-scoped replay (`ops.inbox.read`, `ops.inbox.replay`). Retry is the sender's re-delivery, no background worker |  _State machine is the shared `@kiorex/engines` `inboxRunner`; Lab keeps the Prisma store, the permanent-answer rule and the operator list._
| Report events to Kiorex and the ordering Clinic (G-P0-01, E46 outbound) | **BUILT**, Clinic delivery **OFF** (`LAB_CLINIC_EVENTS=on`, plus a per-client callback set by the owner: `PUT /integration-clients/:id/callback`, https or local http, secret sealed; the URL path must be the Clinic's `/marketplace/v1/lab-order-documents/events`, which has no `/api/v1` prefix, else 400 `CALLBACK_PATH_INVALID`). `LabResultReleased`, `LabReportCorrected`, `LabReportRevoked`, `LabCriticalEscalated`, `LabOrderStatusChanged` go to the clinic that placed the order (`LabOrder.sourceClientId`), signed with the Kiorly request scheme the Clinic marketplace guard verifies; `LabStructuredResultsShared` also goes to that clinic as its own copy (ADR-080 amendment 1, G-XP-05, 3 Dec 2026): event id `evt_labstructc_<versionId>`, `consentEvidence.channel` and `scope` = `KIORLY_CLINIC_IMPORT` (or `KIORLY_NURSE_IMPORT`), `consentToken` = the release record id, one per version (a correction's values replace the old ones), re-checked against consent at dispatch; the vault copy still needs the vault consent. Ids only; content through `GET /integration/v1/reports/:id/pdf` (own client, current consent, not revoked: 404/403/410). Per-order ordering (`orderingKey`, `seq`), dead letter after 10 attempts, `/ops/outbox/dead-letters`, `/ops/outbox/blocked` (orders held behind a failing head row) and audited `/ops/outbox/replay` (`ops.inbox.*`, reason required). Consent withdrawn before dispatch: row `SUPPRESSED`, audited | Tests `g-p0-01-lab-events.e2e`, `closure-flow.e2e`. The Clinic consumer must accept `LabStructuredResultsShared` (Clinic owner). |
| Communications through the Kiorex hub (ADR-101 part D) | **BUILT**, **OFF** (`lab.comms_via_hub`, launch-locked, depends on `kiorex.comms_ingress`; contracts 1.33.0 template catalogue, engines 0.9.0 `commsClient`; one key per purpose via `templateKeyFor`, variables `org` only where declared, ids in `deepLink.ref`, checked with `checkTemplateVariables`; conversation replies have no catalogue template and stay on the existing sender). Per organisation `comms_hub.mode`: `shadow` (default; legacy sends, the hub gets `dryRun` copies) or `primary` (the hub sends; legacy provider skipped). Seams: `MessagingAdapter.send` (one request per `NotificationAttempt`, idempotency key = attempt id) and `MobilePushService.send` (inbox row always local; devices in `recipient.push`). `CommsOutbox` written in the caller's transaction; dispatcher every 5 s with backoff and breaker. Critical values: `CriticalAlert` dashboard, acknowledgement and escalation unchanged; `sendWithLocalFallback`, the hub is never awaited; `CommunicationFailed` or no delivery within 15 min = FAILED attempt = existing `CriticalDeliveryIssue` path. Callbacks `POST /webhooks/kiorex/communications` (verified, replay-deduped). Env references only: `KIOREX_COMMS_URL`, `KIOREX_COMMS_PRODUCT_KEY` (else `KIOREX_PRODUCT_KEY`), `KIOREX_COMMS_REQUEST_SECRET`, `KIOREX_COMMS_CALLBACK_SECRETS` | Test `comms-hub.e2e`. Retention: every 6 h, `recipient` and `variables` are cleared from rows final for 7 days (audited). Not built: replies receiver and recipient lookup (Lab sends recipients inline; no async `CommunicationRequested` path), stage 6 removal of legacy senders. VOICE stays local. |
| Lab Device Gateway, real analyzers (ADR-106) | **BUILT**, **OFF** (`lab.device_gateway`, launch-locked; contracts 1.41.0). The agent (`apps/gateway`) speaks ASTM E1381/E1394, HL7 v2.5.1 ORU^R01 over MLLP, result files (CSV/XML) and, optionally, POCT1-A; it answers host queries (ASTM Q, HL7 QBP^Q11 to RSP^K11) from its encrypted worklist and can push OML^O21. API: signed and verified requests (5 min, single-use nonce); results always preliminary (no auto-verification from device data); per-device mapping with expected unit and measuring range (`PUT /analyzers/instruments/:id/mappings`), where an unknown code, a wrong unit or an out-of-range value is held for a person with the reason; device registration with credential references only (`PUT /analyzers/instruments/:id/connection`; the DB refuses a value). Lab web: *Devices > Connection and mapping*. | Tests `device-gateway.e2e` (6), `device-gateway-flow.e2e` (real agent: order to release to Clinic and Kiorex, with a garbled frame, a duplicate, an unknown code, offline catch-up), `file-parsers.node.test`, gateway `device-gateway.test` (9), Playwright `lx-devices`. No analyzer connected: vendor checklist `_docs/lab/LAB_DEVICE_ONBOARDING.md`. |
| Patient identity events (G-P1-07, contracts 1.37.0) | **BUILT**, **OFF** (`lab.identity_events`, launch-locked: PDPL counsel and a consumer that acts on Lab merges are the gate). A merge a person decides in the registry (`POST /patients/:id/merge`) publishes `PatientIdentityMerged` (opaque Lab ids, deterministic id `evt_patmerge_<mergedId>`) in the merge transaction; nothing for a refused merge or a STANDALONE lab | Test `identity-events.e2e` (3). Kiorex (ADR-102) acts on clinic links only, so today no consumer acts on it. |
| Kiorex result-delivery holds (G-P1-07, contracts 1.42.0) | **BUILT**: `POST /integration/v1/result-delivery-events` (Kiorex client only, signed) accepts `LabResultDeliveryHeld` (ACCOUNT_MISMATCH, optional mergeId) and `LabResultDeliveryResolved`. Each is contract-checked, accepted only for this organisation's own lab and report, deduplicated by event id through the shared inbox (consumer `kiorex-result-delivery`, replayable), and audited as `report.kiorex_delivery_held` / `_resolved`. Nothing clinical changes. | Test `result-delivery-events.e2e` (2). |
| Contract pin, producer metadata, engine adoption, single sender (G-P1-01/02/03/04, ADR-101) | **BUILT**: `@kiorex/contracts` 1.37.0 and `@kiorex/engines` 0.9.1 vendored. `contract-pin.node.test` checks four things: the installed version equals the pin; every index event with a Lab producer has a Lab emit site; every emitted contract event names the Lab; `LabFacilityRecordUpdated` stays off the index (a REST call). `arch-fitness.node.test` (ADR-100 P1/M1/D1) runs with an empty baseline: no engine copies, no cross-module deep imports (modules expose `index.ts`). `single-sender.node.test`: SMS, WhatsApp, e-mail and push leave only through `MessagingAdapter` and `MobilePushAdapter`, both of which carry the hub switch | The outbound outbox stays local: `@kiorex/engines` has no outbox module. Inbound is on the shared `inboxRunner` (DLQ, audited replay). |
| Failure paths (G-P1-06) | `apps/api/test/failure-paths.lab.json` maps every F4 failure path of the user-flow registry (and F5-critical) to Lab tests, with recorded runs; `failure-paths.node.test` fails if a pointer no longer names a real test | |
| Audit tamper evidence (E48) | **BUILT**: hash chain with append-only seals, `GET /audit-logs/integrity` and `POST /audit-logs/integrity/seal` (`audit.verify`), optional sweep `LAB_AUDIT_SEAL_INTERVAL_MIN`; an attacker who also rewrites the seals needs an external copy of the head hash |  _Now the shared `@kiorex/engines` `auditChain`; Lab keeps only the Prisma store adapter and the append-only trigger check._
| Safety rule approval (E22) | **BUILT**, **OFF**: critical-value and delta-check limits change only through an approved version by a different clinical user (`LAB_SAFETY_RULE_APPROVAL=on`); named approvers and clinical sign-off are **UNVERIFIED** |
| Purpose-bound consent (E19) | **BUILT**, **OFF**: lab-to-lab referral data and returned results need an active, unexpired, unrevoked patient grant (`LAB_CONSENT_CHECK=on`, `@kiorex/engines` ConsentLedger); counsel review of consent law **UNVERIFIED** |
| Authorization parity (E02) | **BUILT** (test): live RBAC compared with the `@kiorex/engines` policy for every role and permission (`policy.parityMismatches`), default deny, cross-tenant denial and separation-of-duty pins; every route is `@Public`, `@Perm` or on a pinned signed-in-only list (testkit `routePolicy`). The live RBAC stays the decision point |
| Purchase-order approval tiers (E27) | **BUILT**, **OFF**: per organisation, a PO is sent only after the engine-decided number of different people approved it by total (default 1/2/3 at 5,000 and 50,000 EGP), its creator never counts (`po.approve`, `PUT /inventory/po-approval-policy`). No UI |
| Price-list approval (E24) | **BUILT**, **OFF**: per organisation, a price change is parked and a different person with `price.approve` applies it (`/price-approvals`); live prices do not move on a request. No UI |
| State machines (E44) | **BUILT** (tests): procurement request table, order status as a pure monotone function (property tests), out-of-order specimen, report and purchase-order steps refused with state unchanged |
| Reporting integrity (E49) | **BUILT** (tests) and **FIXED**: report totals equal source rows, organisations never mix; a lab-restricted user could widen any report to another lab with `?labId=`, now 403 |
| Layered configuration (E07) | **BUILT**, nothing reads it yet: global (code, lockable) > organisation > lab on the shared `configStore.ConfigRunner`; registered keys only (`/config`, `settings.manage`), audited |
| Feature flag gate (E06) | **BUILT**: the decision (dependency, launch lock, expiry, global, market, organisation) is the shared `flagGate`; Lab keeps the snapshot fetch and cache, the definitions and the guard |
| Provider ports (E32 bank feed, E45 analyser, E47 upload scan, E38 push) | **BUILT**, all four switches **OFF** (`LAB_PROVIDER_BANK_FEED`, `LAB_PROVIDER_ANALYSER`, `LAB_PROVIDER_MALWARE_SCAN`, `LAB_PROVIDER_PUSH` = `simulated`; the env value is the ceiling: off, simulated, sandbox, live), **FIXTURE_TESTED only**, `realProviderVerified` always false: the shared `@kiorex/engines` provider runtime and fixture adapters; bank feed is a SIMULATED preview and imports into the CSV reconciliation only from a LIVE result; HL7 and ASTM parse-only route; fail-closed scan on both upload paths; push via the port. Simulated mode is refused in production; `live` is not configured (no vendor adapter, no credentials). `GET /ops/providers` shows the state |
| Provider settings per organisation | **BUILT**, default OFF: `GET /providers`, `PUT /providers/:family` (owner and lab director, `providers.manage`) on the engine's `provider_settings` store; mode (simulated, sandbox, live), adapter, `env:NAME` secret references only; a move to live needs a reason and a second person (the requester cannot approve); the env switch is the kill switch and ceiling (off always wins, a mode above it is blocked, no fallback between modes). No real provider is configured or verified |
| Shared engines package | **BUILT**: matching and SLO maths come from `@kiorex/engines` (vendored tarball, ADR-099) |
| Containers | API image and web image run as a non-root user (web: nginx-unprivileged, port 8080) |
| Deployment state | kx-test runs API image `dafeba0` (1 Dec 2026, additive migration `bank_reconciliation`); not deployed anywhere else |
| Tests (last reported) | API 452 unit and 442 e2e (1 Dec 2026, local throwaway Postgres), gateway 174/174, web unit 162 (`_docs/lab/LAB_STATUS.md`) |
| Real analyzers, LOINC licence review, legal-signature provider, pathologist and regulator review | **UNVERIFIED** |

Run and test: see the sections above; start from `_docs/lab/LAB_STATUS.md`.

Labels: **BUILT** (code and tests pushed), **FIXTURE_TESTED** (local mocks or fixtures only), **SIMULATED** (built-in simulator), **OFF** (flag or mode keeps it disabled), **UNVERIFIED** (needs a human, vendor, regulator or counsel). This service runs on kx-test only (1 Dec 2026); there is no pilot or production deployment. Diagram atlas (system, eRx, Lab, Radiology, provider config, identity, environments): `kiorex-v2/_docs/handbook/02_Architecture_and_Diagrams.md`. Handoff and remaining work: `kiorex-v2/_docs/LLM_HANDOFF.md` (section 12 and later). Go-live checklist: `kiorex-v2/_docs/LAUNCH_PREPARATION_GUIDE.md`.

## Documentation

| Document | What |
|---|---|
| [Docs/README.md](Docs/README.md) | Index of this repository's documents |
| [Docs/OVERVIEW.md](Docs/OVERVIEW.md) | Full overview that used to be this README |
| [Docs/PRODUCT_AREAS.md](Docs/PRODUCT_AREAS.md) | Engine, staff screens, field visits, verification, catalogue, identity |
| [Docs/OPERATIONS.md](Docs/OPERATIONS.md), [Docs/DEPLOYMENT.md](Docs/DEPLOYMENT.md) | Runbook, upgrades, deployment |
| [Docs/TESTING.md](Docs/TESTING.md), [Docs/TEST_DATA.md](Docs/TEST_DATA.md) | Testing and synthetic data |
| [Docs/API.md](Docs/API.md), [Docs/FHIR_MAPPING.md](Docs/FHIR_MAPPING.md) | API and FHIR mapping |
| [Docs/NEEDS_HUMAN.md](Docs/NEEDS_HUMAN.md) | Items only a human can close |
| [Workspace handbook](https://github.com/mshall/kiorex-workspace/blob/main/_docs/README.md) | Ecosystem documentation: 12-document handbook with diagrams, five PDFs, Phase 0 verdict |
