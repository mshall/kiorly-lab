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
| SLO and burn-rate alert (E50) | **BUILT**: `GET /ops/slo` from the process-local request stats (this process, one hour; not fleet availability) |
| Shared engines package | **BUILT**: matching and SLO maths come from `@kiorex/engines` (vendored tarball, ADR-099) |
| Containers | API image and web image run as a non-root user (web: nginx-unprivileged, port 8080) |
| Deployment state | kx-test runs API image `dafeba0` (1 Dec 2026, additive migration `bank_reconciliation`); not deployed anywhere else |
| Tests (last reported) | API 441 unit and 387 e2e (1 Dec 2026, local), gateway 174/174, web unit 162 (`_docs/lab/LAB_STATUS.md`) |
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
