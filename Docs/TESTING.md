# Testing guide

How to run, seed and test. Synthetic data index: TEST_DATA.md.

> Consolidated 1 Dec 2026 from 1 documents; the earlier files stay in git history. Status labels are unchanged.

## Contents

1. Kiorly Lab test guide (DEV ONLY)

---

## Kiorly Lab test guide (DEV ONLY)

_Former file: `Docs/TESTING.md`_

> **DEV ONLY / synthetic.** All names, phones, e-mails, passwords, OTPs and TOTP seeds below are fake values for the local stack; they are refused when `NODE_ENV=production`; the web app shows no test-user panel or demo hints in any build. Providers are mocked (dev inbox / logs, PSP `sandbox-fake`, video `mock`). No tax-authority integration.
> This guide is the repo's slice of the workspace guide `TESTING.md` (parent folder `kiorex-v2/`, not part of this repository). Facts verified against the seeds and dev databases on 23 Nov 2026.

### Run the stack and seed it

```bash
# from the workspace root (kiorex-v2/): Postgres :5433 + the five APIs (Passport :4400, Kiorly :3010, Kiorly :4000, Pharmacy :3100, Lab :3200)
e2e/scripts/up.sh --build --seed      # first time; later just e2e/scripts/up.sh (stop: e2e/scripts/down.sh)
scripts/seed-all.sh                   # idempotent demo data in dependency order (--reset re-creates demo rows only)
```
One service only: `e2e/scripts/up.sh --restart --only=passport|kiorly|kiorex|pharmacy|lab > /tmp/up.log 2>&1`. Never touch ports 3000 / 5173 / 5175. Tests you run change data (a cancel stays cancelled): re-seed for the starting state.

```bash
cd kiorly-lab
npm run dev -w web                        # Kiorly Lab web :5193 (LAB_WEB_PORT overrides); API :3200
cd apps/api && npm run db:seed && npm run db:seed:demo && npm run db:seed:mobile   # no true reset
cd apps/web && npm run check:dev-test-users
```

URL: http://localhost:5193/login (API http://localhost:3200/api/v1, `POST /auth/dev-login {orgSlug,email}`, AUTH_MODE=dev only).

### No test users in the UI

The web app shows no test-user panel, quick-pick or demo hints in any build. In dev auth mode the sign-in form takes the lab slug and e-mail you type (seeded values are in the Test users section below, or sign in via `POST /auth/dev-login`); `scripts/check-no-dev-test-users.mjs` (also `src/lib/no-demo-ui.node.test.ts`) asserts none of them is in the production or development bundle.

### Test users: 3.5 Kiorly Lab web (:5193, dev-login, no password)

Three labs times nine roles = 27: `demo-lab` (Cairo Diagnostics Lab, Pro, full demo data), `chain-lab` (Delta Diagnostics Group, Enterprise), `basic-lab` (Starter Lab, Lite). Logins are `<role>@<slug>.test` with role in `owner`, `director`, `signatory` (pathologist), `tech`, `phleb`, `reception`, `manager`, `supervisor`, `finance`. All 27 verified.

### Flows

#### 4.7 Kiorly Lab (L1-L9)

http://localhost:5193/login.

1. **Reception (`reception@demo-lab.test`).** New order for a registered patient (for example Hala Fouad): CBC plus a lipid panel, routine: order AWAITING_COLLECTION, invoice created, take a cash payment; issue a STAT queue ticket (appears on `/queue-board`).
2. **Phlebotomy (`phleb@`).** `/phleb`: today's home-collection stops; collect a specimen with labels. *Expected:* COLLECTED with a custody event; Validation is not available to this role (7 permissions).
3. **Accession, enter, validate, release.** `tech@`: receive `DEMO-NL3-EDTA`, enter and technically validate results (a delta check may flag); `signatory@`: medically validate and Release. *Expected:* report version, order RELEASED, report in the Kiorly vault, public link `/r/<token>`.
4. **Critical value (`signatory@`).** Open `DEMO-OPEN-ALERT-001` (K 6.9), acknowledge with a note; it closes with who and when; the other alerts are ESCALATED or ACKNOWLEDGED.
5. **QC failure.** The TSH run (rule `1_3s`) is FAIL and the analyte is blocked; `tech@` runs a passing QC, `signatory@` clears the block.
6. **Kiorly lab booking** (workspace guide 4.2 step 11), **merge duplicates** (`supervisor@` or `manager@`: the two `Ahmed Samy` records), **editions** (`director@chain-lab.test` small chain, `director@basic-lab.test` Basic).

7. **Staff phone and Passport sessions (`owner@demo-lab.test`).** Settings > Staff: add a technologist with a phone `+201000003101` (international format; duplicates refused), see the Passport column ("Waiting for first sign-in", then "Linked" after that person signs in with Kiorly Passport). Revoking the web session on the Passport account page ends the Lab web session (back-channel logout, within a minute). Automated: `e2e/test/21-staff-web-session-revocation.e2e.ts`.

8. **Default sign-in method per organisation (ADR-038 amendment).** Sign in as `director@demo-lab.test`, org `demo-lab`, Settings > General (Lab) or Settings > Pharmacy (Pharmacy): card "Default sign-in method" (Automatic / Kiorly Passport / Password, EN and AR) with "Preselected now" and the Kiorly link state. Pick Password, Save: toast, and `http://localhost:5193/login?org=demo-lab` now opens with the Password tab selected; pick Kiorly Passport and it opens on Passport; both tabs are always there. Without `?org=` the browser's remembered org (set by the last sign-in here) is used, then the deployment default (`SIGNIN_DEFAULT_METHOD`, PASSPORT on this local stack). A method you used last on this browser wins over all of these. A cashier or technologist cannot change it (403). The login is one-product (split panel, Sun/Moon/Monitor theme icon, globe language control, light default) and has a "Switch product" link to Kiorly Home. Tests: `cd apps/web && SIGNIN_BASE_URL=<web> npx playwright test -c playwright.signin.config.ts`; API: `test/signin-default.e2e.test.ts`, `src/auth/sign-in-default.node.test.ts`.

More: `DEMO_DATA.md` (L1-L9), `Docs/TEST_DATA.md`.

**V5 P1 fixture (13 Dec 2026):** reject → recollection → collect replacement — `apps/api/src/modules/specimens/v5-reject-recollect.node.test.ts` (FIXTURE_TESTED, flags OFF).

**Enterprise §28 fixture (14 Dec 2026):** reject → replacement → release v1 → corrected release v2 — `apps/api/src/modules/specimens/v5-reject-report-lifecycle.node.test.ts` (FIXTURE_TESTED, flags OFF). Evidence: `_docs/enterprise-product-completion/28_LABORATORY_ENTERPRISE_DEPTH.md`.
