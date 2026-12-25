# Operations: runbook and upgrade notes

Runbook, upgrades and toolchain notes. Deployment: DEPLOYMENT.md.

> Consolidated 1 Dec 2026 from 2 documents; the earlier files stay in git history. Status labels are unchanged.

## Contents

1. Kiorly Lab - runbook
2. Upgrade notes: dependencies and toolchain (20 Nov 2026)

---

## Kiorly Lab - runbook

_Former file: `Docs/OPERATIONS.md`_

### Running locally
- **Ports**: API 3200 (`/api/v1`), web 5193, Postgres 5433 (db `kiorly_lab`, tests `kiorly_lab_test`). If another process owns a port, run beside it with `PORT=3201` (API) and `LAB_WEB_PORT=5194 LAB_API_ORIGIN=http://127.0.0.1:3201` (web).
- **Database**: `npm run db:setup` (creates the databases, applies migrations). New migrations: `apps/api/scripts/new-migration.sh <name>` (non-interactive: diffs against a throwaway shadow DB, writes the folder, applies it).
- **Seeds** (synthetic, guarded by `DEMO_SEED_ALLOWED=true` + non-production environment): `npm run db:seed -w api` (base tenant `demo-lab` **plus the LIS dataset**), `npm run db:seed:demo -w api` (nurse/Kiorly orders), `npm run db:seed:lis -w api` (LIS dataset only, idempotent; for tenants seeded before the LIS modules existed). Logins `<role>@demo-lab.test` for owner, director, signatory, tech, supervisor, phleb, reception, finance, manager.
- **Tests**: `npm test` (api unit + e2e on `kiorly_lab_test`, then web), `npm run test:e2e -w api`, `npm run e2e -w web` (Playwright; override ports with `LAB_E2E_API_PORT` / `LAB_E2E_WEB_PORT`).

### Standalone vs integrated
- **Choose**: Settings > General > Operating mode, or `PUT /api/v1/settings {"integrationMode":"STANDALONE"|"INTEGRATED"}` (owner / manager with `settings.manage`). Self-serve onboarding creates STANDALONE tenants; tenants created before the setting existed are INTEGRATED.
- **STANDALONE**: no external service is contacted or accepted. Partner requests are refused `403 INTEGRATION_DISABLED`; `OutboxService.enqueue` validates the event and drops it (no rows), so there is nothing to retry. Delivery of reports to patients/doctors uses the (mock) messaging adapter and secure links only. Nothing to configure, nothing to monitor beyond the app and the database.
- **INTEGRATED**: register partners with `POST /integration-clients {source:"KIORLY_BOOKING"|"KIORLY_CLINIC"|"KIORLY_NURSE", kiorlyBaseUrl?}` (secret shown once). Dev registers `kl_dev_kiorly`, `kl_dev_clinic`, `kl_dev_nurse`. Run against Kiorly: `KIORLY_MODE=real KIORLY_BASE_URL=http://localhost:4000 FLAGS_POLL_ENABLED=true KIORLY_PRODUCT_KEY=ff_kiorly-lab_dev KIORLY_PRODUCT_SECRET=ff_dev_secret_change_me OUTBOX_POLL_INTERVAL_MS=1000`.
- **Switching INTEGRATED -> STANDALONE**: pending outbox rows stay and are delivered if you switch back; new events are not recorded while standalone. Switching back does not replay events produced meanwhile (a standalone lab never told the partner about them).
- **Stuck events** (integrated): `OutboxEvent.status=FAILED` after 10 attempts -> fix the cause and reset to PENDING; Kiorly de-duplicates on eventId. Flag snapshot 401: sign the poll with the contract helper (ms timestamp, query-less path).

### Day-to-day operations
- **Reception**: `/reception` queue and appointments; `/queue-board` is the waiting-room screen (codes only, no names; open it full-screen on a TV browser logged in as reception).
- **QC**: run controls daily; a failed run opens a QC block and sends unreleased results back; clearing needs a documented passing run (`qc.clear_block`). Retire expired lots in Quality > QC lots (retired or expired lots refuse runs).
- **Inventory**: consumption is automatic on the first result of an order item and on every rerun (FEFO). A shortfall never blocks a result: it is logged as a movement with `shortfall` and shown on the Inventory KPIs. Dispose expired stock and run counts monthly.
- **Retention**: stored samples are kept per `RetentionRule` (default 7 days); Storage > Disposal due lists what can go.
- **Reports**: a report is rendered once at signing with the active template and stored; changing a template never alters a signed report. The QR on every report opens `/verify/:reportId` (genuine / superseded, no patient data).
- **Backups**: append-only tables (audit, custody, QC runs, ledgers, stock movements, refunds, consents, report versions) are protected by DB triggers; restore from DB backups, never by editing rows. Seeds cannot be re-run to "reset" released data: recreate the database.
- **Doctor portal links**: issued per referrer (Referrers > Doctor portal); only the token hash is stored; revoke or re-issue any time. Reports are downloadable only when released **and** the patient consented to the `REFERRER_PORTAL` channel.

---

## Upgrade notes: dependencies and toolchain (20 Nov 2026)

_Former file: `Docs/OPERATIONS.md`_

Everything was moved to the latest stable release one logical group at a time (toolchain, build/test tooling, backend libraries, NestJS, Prisma, frontend), with typecheck + lint + unit/e2e tests after each group and a full run at the end. Nothing was silenced with casts or `ts-ignore`. Nothing was deployed or applied (infra edits are validated with `tofu validate` / `tofu fmt` only).

### Versions, before -> after

| Area | Before | After |
|---|---|---|
| Node.js | `>=22` (CI 22, Lambda `nodejs22.x`) | **26 LTS** (`.nvmrc`, `engines >=26`, CI `node-version-file`, `Dockerfile.seed` on `lambda/nodejs:26`, Lambda `nodejs24.x`) |
| npm | 11.x | `engines npm >=11` (npm 12 also installs the lockfile cleanly) |
| TypeScript | 5.7.3 | 6.0.3 |
| NestJS (common/core/platform-express/testing) | 10.4.22 | 12.5.1 |
| `@nestjs/swagger` / `@nestjs/cli` / `@nestjs/schematics` | 7.4.2 / 10.4.9 / 10.2.3 | 12.1.2 / 12.0.15 / 12.0.16 |
| Prisma (client, CLI) | 6.19.3 | 7.10.1 (+ `@prisma/adapter-pg` 7.10.1, `pg` 8.23) |
| React / React DOM | 18.3.1 | 19.3.1 |
| Vite / `@vitejs/plugin-react` | 6.4.6 / 4.7.0 | 8.3.8 / 6.3.0 |
| Tailwind CSS | 3.4.19 (+ autoprefixer) | 4.3.5 (`@tailwindcss/postcss`, autoprefixer removed) |
| TanStack Query | 5.108 | 5.108.1 (already latest) |
| i18next / react-i18next | 24.2 / 15.7 | 27.2 / 18.0 |
| ESLint | 9.39 | 9.39 -> 10.15 |
| `eslint-plugin-react-hooks` | 5.2 | 7.1 (React Compiler rules on) |
| typescript-eslint / globals | 8.18 -> 8.73 / 15 -> 17 | |
| class-validator / jose / dotenv / pdfkit / fast-check | 0.14 / 6.2 / 16 / 0.20 / 3.23 | 0.15.1 / 6.2.18 / 18 / 0.21 / 4.10 |
| `@types/node` / `@types/express` | 22 / 4 | 26 / 5 |
| Playwright / axe | 1.65 / 4.14 | unchanged (already latest) |
| GitHub Actions | checkout v4/v6, setup-node v4, github-script v7, trivy 0.28.0, setup-tflint v4, setup-opentofu v1 | checkout v7, setup-node v7, github-script v9, trivy v0.36.0, setup-tflint v6, setup-opentofu v2 |
| OpenTofu / providers | 1.13.9, aws 6.73, random 3.9, archive 2.8 | already latest (constraints unchanged; `tofu validate` + `fmt -check` pass with `nodejs24.x`) |

Tests after the upgrade: 109 unit + 153 e2e, 24 web unit, 2 Playwright; `npm audit` reports 0 vulnerabilities; OpenAPI regeneration shows no semantic drift; `npm ci` from a clean clone works (vendored tarballs intact).

### Pinned / blocked (and what unblocks it)

| Item | Pinned at | Why | Unblocks when |
|---|---|---|---|
| TypeScript | 6.0.3 (latest is 7.0.2, the native compiler) | `typescript-eslint` 8.73 peers `typescript <6.1`, `@nestjs/swagger` 12 peers `^5.5 \|\| ^6`, `@nestjs/cli` 12 ships `~6.0`; the Prisma generator and Nest decorator metadata path are not validated on 7 | typescript-eslint, Nest CLI/swagger declare TS 7 support; then bump and re-run typecheck + build |
| Prisma | 7.10.1 (8.0.0 is only a release candidate) | no stable 8 yet | Prisma 8 GA: bump `prisma`, `@prisma/client`, `@prisma/adapter-pg` together and re-read the migration guide |
| PostgreSQL in CI | `postgres:16-alpine` | binding stack rule (production RDS parity); the suites also pass on the local PostgreSQL 18 cluster | founder/infra decision to move RDS to 18 |
| `@kiorly/contracts` | 1.6.0 tarball in `vendor/` | vendored on purpose; owned by `kiorly-contracts` | republish from `kiorly-contracts`, replace the tarball, `npm install` |

### What changed in the code (and why)

- **TypeScript 6**: removed deprecated `baseUrl`; `tsconfig.build.json` now sets `rootDir: ./src` and keeps `tsBuildInfoFile` inside `dist/` (otherwise `nest build` deletes `dist/` and then emits nothing because the build-info says "up to date").
- **NestJS 12** (core packages are ESM-only; the CommonJS app loads them through `require(esm)`, fine on Node 26): `@types/express` 5; class-validator 0.15 (was held at 0.14 until swagger 12 because swagger 7 blocked hoisting it); the raw request body for HMAC verification now comes from `NestFactory.create(AppModule, { rawBody: true })` / `createNestApplication({ rawBody: true })` instead of a `verify` hook (removed from the body-parser option type).
- **Test runner**: API tests run under `@swc-node/register` (as before in pharmacy; lab moved off `tsx`). `tsx` converts ESM-only Nest packages to a second CJS copy, which broke `instanceof StreamableFile` (PDF downloads returned JSON). Production uses `node dist/main.js` and is unaffected.
- **Prisma 7**: `generator client` is now `prisma-client` (`output = ../src/generated/prisma`, `moduleFormat = "cjs"`; the directory is gitignored and created by `npm run prisma:generate -w api` (Prisma 7 CLI is `prisma7` since W503, see Docs/PRISMA_8_SIDE_BY_SIDE.md), which `typecheck`/`build` already run); datasource URL moved to `apps/api/prisma.config.ts`; the runtime uses the `pg` driver adapter through `src/prisma/pg-adapter.ts`, which translates the Prisma-style URL parameters (`schema`, `connection_limit`, `connect_timeout`, `pool_timeout`) and keeps `sslmode=no-verify` working; all imports moved from `@prisma/client` to the generated client; `Prisma.Decimal.Value` -> `DecimalValue` (in `src/common/money.ts`); `Prisma.dmmf` in the schema smoke test replaced with `Prisma.ModelName` and `<Model>ScalarFieldEnum`. `prisma migrate dev` no longer generates, so `db:migrate` runs `prisma generate` after it. All migrations apply to an empty database and `prisma migrate diff` reports no difference. `Dockerfile.seed` installs `prisma@7.10.1` and ships `prisma.config.ts`. The CLI's transitive `effect` (ReDoS advisory, exact-pinned by `@prisma/config`) is overridden to 3.22.5 in the root `package.json`.
- **React 19 / react-hooks 7**: the new purity and set-state-in-effect rules were fixed in code (lazy `useState` initialisers for `Date.now()`, state derived during render instead of effects, `.then` instead of sync `setState` in effect callbacks, a loop instead of a reassigned closure variable in the donut chart). Pages that call `useTranslation().t` as a plain function type now use i18next's `TFunction`.
- **Tailwind 4**: ran the official upgrade tool, kept the brand preset through `@config`, fixed one over-eager codemod (`variant="outline"` had been rewritten to `outline-solid`). Visual/axe checks via Playwright pass.
- **Playwright**: ports and database are now overridable (`LAB_E2E_API_PORT/LAB_E2E_WEB_PORT/LAB_E2E_DATABASE_URL`) so the suite can run beside a dev stack.
- **lab OpenAPI script**: `tsc` 6 refuses file arguments next to a `tsconfig.json`; the script passes `--ignoreConfig --types node`.
- `@kiorly/field-visit` is vendored as `vendor/kiorly-field-visit-0.1.0.tgz` (built from `clinics-management/packages/field-visit`). It has no runtime dependencies, so nothing in it needed upgrading here; a newer build can be dropped into `vendor/` later (keep the `file:` dependency and re-run `npm install`).

### Things to know before deploying (not done here)

- `Dockerfile.seed` was edited but the image could not be built in this session (Docker daemon was not running); build it once before the next seed deploy.
- Prisma 7 + `pg` verifies TLS certificates; the seed Lambda URL uses `sslmode=no-verify`, the API in AWS needs either the same or the RDS CA bundle via `NODE_EXTRA_CA_CERTS`.
- The new `nodejs24.x` Lambda runtime passes `tofu validate` with provider 6.73; confirm it is available in `eu-central-1` before the next apply.
- Standalone Prisma Accelerate URLs are not supported by the driver adapter (not used here).


## Marketplace and control-plane outage (service separation, stage 1)

Last-known-good flag cache (the consumer is the shared `@kiorly/flag-snapshot` 0.3.1 slim pack, vendored as `vendor/kiorly-flag-snapshot-0.3.1.tgz`; Lab's names, settings and table mapping are in `apps/api/src/feature-flags/lab-flag-snapshot.factory.ts` and `flag-lkg.ts`; to upgrade, build a new tarball with `tools/pack-slim.mjs` from `kiorly-backend-components` into an empty scratch folder, copy only the tarball, update `apps/api/package.json` and run `npm install`; pin `3be92863` or later, never `06ea519c`): the last control-plane snapshot is stored in `FlagSnapshotCache` (our own database), verified again on restore (signature and product), and served while the control plane or marketplace is down.
- `KIORLY_FLAGS_LKG_MAX_AGE_MS` (default 86400000, range 60 s to 30 d): inside this age the cache is served as is. Past it (only when `FLAGS_POLL_ENABLED=true`) every launch-locked flag is forced OFF until a fresh snapshot arrives; other flags keep their cached value and an OFF never turns ON. A time-boxed restriction that lapses while the cache is unconfirmed stays in force.
- `KIORLY_FLAGS_MAX_STALE_MS` (AH-C4 G4) is the same bound and wins when set (`0` = no bound); `KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS` (opt-in, unset everywhere, founder decision D4) lets an already-satisfied, non-MFA launch-locked flag stay open up to that longer age. One mechanism: the expired view closes held launch-locked flags, never opens anything, and never turns an administrator OFF back ON.
- Anti-rollback (V20.2 s11): a validly signed snapshot with a LOWER version than the applied one is refused (`rejectedRollback` in the flag meta, last good copy kept; equal version is idempotent). A deliberate reset of the origin's version counter needs the operator override `KIORLY_FLAGS_ACCEPT_VERSION_RESET=kiorly-lab` (logged).
- No snapshot and no cache: code defaults, launch-locked flags OFF. Never fail open.
- `KIORLY_FLAGS_FETCH_TIMEOUT_MS` (default 5000) bounds each poll; a failing control plane is retried with backoff (5 s doubling to 5 min). Webhook-triggered refreshes always try.
- Only Lab's variables above are read; the shared module's other switches (`KIORLY_CONTROL_PLANE_URL`, `KIORLY_FLAGS_HOLD_EXPIRED_OFF`, `KIORLY_FLAGS_LOCAL_OFF`, `KIORLY_FLAGS_TIMEOUT_MS`) do nothing here (pinned in `flag-snapshot-shared.node.test.ts`). With no `KIORLY_PRODUCT_SECRET` a stored copy cannot be verified and is ignored (cold start); a signed body must carry this product, an integer version, `generatedAt` and rows with `key` and `values`.
- State and counters (versions, ages, counts; no organisation or person data) are in the internal `GET /health/ready` answer under `flagCache`, and state changes are logged.
- Drill: `src/feature-flags/flag-lkg.node.test.ts` starts a control plane, kills it, restarts the product, and asserts the decisions stay the same; a cold start without cache keeps launch-locked OFF.

Marketplace API calls go through a circuit breaker (`src/common/outbound-breaker.ts`, `KIORLY_MP_BREAKER_THRESHOLD` default 5, `KIORLY_MP_BREAKER_OPEN_MS` default 30000): breakers `marketplace.outbox` (a delivery refused by an open breaker is deferred: the row keeps its attempt budget and is looked at again after 30 s), `.leads`, `.funnel`, `.connect`, `.statement`, `.reference-feed`. Every caller already had a timeout and a graceful fallback; the breaker makes it fail at once instead of waiting. State is in `marketplaceBreakers` of the same health answer.
