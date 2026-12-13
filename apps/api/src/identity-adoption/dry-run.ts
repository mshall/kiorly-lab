/**
 * Read-only identity adoption report. Usage: node --require @swc-node/register src/identity-adoption/dry-run.ts [--org <id>]
 * Prints mapping keys and counts only (no names, no registration numbers). Writes nothing.
 */
import { dryRunMapping } from "@kiorly/contracts";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../prisma/pg-adapter";
import { labIdentityRecords } from "./adapter";
import { registryResolver } from "./resolver";
import { kiorlyEnv } from "../common/env-compat";

async function main() {
  const i = process.argv.indexOf("--org");
  const prisma = new PrismaClient({ adapter: createPgAdapter() });
  try {
    const records = await labIdentityRecords(prisma, kiorlyEnv(process.env, "OIDC_ISSUER"), i > 0 ? process.argv[i + 1] : undefined);
    console.log(JSON.stringify(await dryRunMapping(records, registryResolver())));
  } finally {
    await prisma.$disconnect();
  }
}
if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
