// Prisma 8 CLI configuration (W503/W476, side-by-side adoption). Prisma 7 still owns the runtime client, `migrate` and the migration history
// (prisma7.config.ts, bin `prisma7`); Prisma 8 only reads the SAME prisma/schema.prisma as its contract (prisma7Schema) and emits
// src/generated/prisma8/contract.{json,d.ts} (gitignored, rebuilt by `npm run prisma8:emit`). Nothing here writes to a database.
// The capability list is the LOWEST engine in use (RDS and TEST are 16 until the engine upgrade); raise it with a re-emit and `db sign --no-advance-ref` after that.
// Never run `prisma db sign`/`db migrate` from this config against a shared database before the per-database hand-over decision (founder gate).
import { config as loadEnv } from "dotenv";
import { definePrismaConfig } from "prisma/config";
import { defineConfig as ormConfig, postgres16, postgresDriver, prisma7Schema } from "@prisma/orm-postgres/config";

loadEnv({ path: ".env", quiet: true });

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema("prisma/schema.prisma", { requiredCapabilities: [...postgres16, ...postgresDriver] }),
    output: "src/generated/prisma8",
    db: { connection: process.env["DATABASE_URL"] ?? "" },
  }),
});
