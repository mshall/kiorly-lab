# Prisma 7 and Prisma 8 side by side (W503, R2 of the rollout; pilot recipe from kiorly-pharmacy PR 109, 26 Dec 2026)

Prisma 7 stays the runtime client and the migration owner. Prisma 8 only reads the same `apps/api/prisma/schema.prisma` and emits a contract. Nothing here writes to a database and no migration history changes.

| What | Command or file |
|---|---|
| Prisma 7 CLI (generate, migrate) | `prisma7` (package `@prisma/prisma7` 7.10.1), config `apps/api/prisma7.config.ts` |
| Prisma 8 CLI (contract only) | `prisma` (8.0.1), config `apps/api/prisma.config.ts` (`prisma7Schema` reads `prisma/schema.prisma`, capability set `postgres16`, the lowest engine in use) |
| Emit the contract | `npm run prisma8:emit -w api` (also part of `npm run prisma:generate -w api`); output `apps/api/src/generated/prisma8/` (gitignored) |
| Pilot test | `apps/api/test/prisma8-side-by-side.e2e.test.ts`: Prisma 8 reads a row Prisma 7 wrote and the reverse (Supplier), a Decimal money column (NetworkOffer) and a `@db.Date` column (CashClose) |

Rules
- Never run `prisma db sign`, `prisma db migrate` or `prisma migration plan` from the Prisma 8 config against a shared, TEST or LIVE database: the per-database hand-over is a founder gate. Use `prisma7 migrate deploy` for migrations as before.
- Never call `npx prisma` for Prisma 7 commands: use `prisma7`. The CI `prisma-pin` check runs with major 8 (the local `prisma` is the Prisma 8 CLI).
- The runtime image (`apps/api/Dockerfile`) keeps its own isolated `prisma@7.10.1` in `/opt/prisma` for `migrate deploy` (its own `prisma` bin and config, `docker-entrypoint.mjs`); it is untouched. `Dockerfile.seed` and the demo-seed Lambda handler call `prisma7`.
- Differences to remember for later route moves (money paths first in the test plan): Prisma 8 returns `Decimal` as `BigNumber` and REFUSES a plain string write to a Decimal column (the pilot test pins this), `@db.Date` is an ISO string, `take/skip` are `limit/offset`, the Prisma 7 error codes (`P2002`) do not exist.
- Lab money surface to cover red-first before any route moves: invoices and payments, cash close (`CashClose`), commission statements, supplier credit and returns (`SupplierReturn`), price lists (`NetworkOffer`), inventory valuation; every `Prisma.Decimal` site and every `P2002`/`P2025` handler is a migration site.
- Rollout plan for the other repos: Clinic `_docs/runbooks/PRISMA_8_ROLLOUT_PLAN.md`.
