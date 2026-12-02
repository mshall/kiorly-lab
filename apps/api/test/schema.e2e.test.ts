import "reflect-metadata";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Prisma } from "../src/generated/prisma/client";
import { loadEnv } from "../src/config/env";
import { PrismaService } from "../src/prisma/prisma.service";
import { schemaSmoke } from "./schema.lab.cases";

/** Prisma 7 has no `Prisma.dmmf`: model names and scalar fields come from the generated `ModelName` / `<Model>ScalarFieldEnum` objects (table name = model name, except the one reviewed @@map below). */
const modelNames = Object.values(Prisma.ModelName);
const scalarFields = (m: Prisma.ModelName): string[] => Object.keys(Prisma[`${m}ScalarFieldEnum`]);

loadEnv(); // DATABASE_URL (test database) must be set before PrismaService is constructed, also when this file runs alone or after others

describe("schema smoke (FROZEN-v1)", () => {
  const prisma = new PrismaService();
  after(async () => { await prisma.$disconnect(); });

  it("schema.prisma carries the FROZEN-v1 banner", () => {
    const src = readFileSync(resolve(__dirname, "../prisma/schema.prisma"), "utf8");
    assert.match(src.slice(0, 600), /FROZEN-v1/);
  });

  it("generated client exposes the expected core models", () => {
    const names: string[] = modelNames;
    for (const n of schemaSmoke.models) assert.ok(names.includes(n), `model ${n}`);
  });

  it("every model is tenant-scoped (orgId) except reference/child tables", () => {
    const missing = modelNames
      .filter((m) => !schemaSmoke.unscoped.includes(m))
      .filter((m) => !scalarFields(m).includes("orgId"));
    assert.deepEqual(missing, []);
  });

  it("migration is applied: every model has a table", async () => {
    const rows = await prisma.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
    const have = new Set(rows.map((r) => r.table_name));
    // the only mapped table is the engine-owned provider_settings (@@map): the engine's SQL addresses it by its own column names
    const src = readFileSync(resolve(__dirname, "../prisma/schema.prisma"), "utf8");
    const mapped = new Map(src.split(/^model /m).slice(1).map((blk) => [blk.split(" ")[0]!, /@@map\("([^"]+)"\)/.exec(blk)?.[1]] as const).filter((x): x is [string, string] => !!x[1]));
    assert.deepEqual([...mapped.keys()], ["ProviderSetting"], "a new @@map must be reviewed on purpose");
    for (const m of modelNames) assert.ok(have.has(mapped.get(m) ?? m), `table ${mapped.get(m) ?? m}`);
  });

  it("domain invariants hold at the database level", async () => {
    await schemaSmoke.invariants(prisma);
  });
});
