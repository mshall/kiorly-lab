// W503 (lab, R2 of the Prisma 8 rollout): Prisma 7 (runtime client, owns migrations) and Prisma 8 (contract read from the same schema.prisma) run side by side on one database.
// Needs the emitted contract (`npm run prisma8:emit -w api`, part of `npm run prisma:generate -w api`). Synthetic data only. Leaf models: Supplier (plain columns),
// NetworkOffer (Decimal money column) and CashClose (@db.Date) as the money and date canaries for the later route moves.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bootApp, makeLab, type Lab, type TestApp } from "./helpers/app";

type Db = { orm: { public: Record<string, any> }; close(): Promise<void> };

describe("Prisma 8 side by side (leaf models: Supplier, NetworkOffer, CashClose)", () => {
  let t: TestApp, lab: Lab, db: Db, BigNumber: new (v: string) => unknown;
  before(async () => {
    t = await bootApp();
    lab = await makeLab(t);
    const rt = (await import("@prisma/orm-postgres/runtime")) as any;
    const { default: postgres } = rt;
    ({ BigNumber } = rt);
    const { contractFromJson } = await import("@prisma/orm-postgres/static");
    const json = JSON.parse(readFileSync(join(__dirname, "../src/generated/prisma8/contract.json"), "utf8"));
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.delete("schema"); // the Prisma-style `schema` query parameter is not a Postgres connection option
    db = postgres({ contract: contractFromJson(json), url: url.toString() }) as unknown as Db;
  });
  after(async () => { await db?.close(); await t.close(); });

  it("Prisma 8 reads a Supplier written by Prisma 7 (strings, Int, Boolean) and filters by tenant", async () => {
    const row = await t.prisma.supplier.create({ data: { orgId: lab.orgId, name: "W503 Supplier", leadTimeDays: 5, paymentTermsDays: 45, active: true } });
    const seen = await db.orm.public.Supplier.where({ orgId: lab.orgId, name: "W503 Supplier" }).first();
    assert.ok(seen, "Prisma 8 must see the Prisma 7 row");
    assert.equal(seen.id, row.id);
    assert.equal(seen.leadTimeDays, 5);
    assert.equal(seen.paymentTermsDays, 45);
    assert.equal(seen.active, true);
    const other = await makeLab(t);
    assert.equal(await db.orm.public.Supplier.where({ orgId: other.orgId, name: "W503 Supplier" }).first(), null, "no cross-tenant row");
  });

  it("Prisma 7 reads a Supplier written by Prisma 8 (database defaults, same table)", async () => {
    const made = await db.orm.public.Supplier.create({ id: `w503-${Date.now()}`, orgId: lab.orgId, name: "W503 P8 Supplier", leadTimeDays: 2, paymentTermsDays: 10, active: true });
    const back = await t.prisma.supplier.findUnique({ where: { id: made.id } });
    assert.ok(back);
    assert.equal(back.name, "W503 P8 Supplier");
    assert.equal(back.leadTimeDays, 2);
  });

  it("money canary: a Decimal column round-trips exactly both ways; Prisma 8 refuses a plain string write", async () => {
    const row = await t.prisma.networkOffer.create({ data: { orgId: lab.orgId, testCode: "W503-CBC", nameEn: "W503 offer", price: "1234.56", updatedBy: "w503" } });
    const seen = await db.orm.public.NetworkOffer.where({ id: row.id }).first();
    assert.equal(String(seen.price), "1234.56", "Prisma 8 reads the Prisma 7 Decimal as BigNumber with the same digits");
    const made = await db.orm.public.NetworkOffer.create({ id: `w503-o-${Date.now()}`, orgId: lab.orgId, testCode: "W503-LFT", nameEn: "W503 P8 offer", price: new BigNumber("0.10"), currency: "EGP", active: true, updatedBy: "w503", updatedAt: new Date() });
    const back = await t.prisma.networkOffer.findUnique({ where: { id: made.id } });
    assert.equal(back!.price.toString(), "0.1");
    await assert.rejects(
      db.orm.public.NetworkOffer.create({ id: `w503-s-${Date.now()}`, orgId: lab.orgId, testCode: "W503-STR", nameEn: "string price", price: "9.99", currency: "EGP", active: true, updatedBy: "w503", updatedAt: new Date() }),
      "a plain string must not be written to a Decimal column through Prisma 8 (BigNumber required): every money route move needs its own red-first test",
    );
    assert.equal(await t.prisma.networkOffer.count({ where: { orgId: lab.orgId, testCode: "W503-STR" } }), 0);
  });

  it("date canary: Prisma 8 reads a @db.Date column as an ISO date string, Prisma 7 as a Date", async () => {
    const row = await t.prisma.cashClose.create({ data: { orgId: lab.orgId, labId: lab.labId, businessDate: new Date("2026-12-25T00:00:00.000Z"), expectedCash: "100.00", countedCash: "99.50", variance: "-0.50", closedBy: "w503" } });
    const seen = await db.orm.public.CashClose.where({ id: row.id }).first();
    assert.equal(typeof seen.businessDate, "string", "Prisma 8 returns a @db.Date column as a string");
    assert.equal(String(seen.businessDate).slice(0, 10), "2026-12-25");
    assert.equal(String(seen.variance), "-0.5");
    assert.ok(row.businessDate instanceof Date);
  });
});
