import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { LOINC_REQUIRED_NOTICE } from "@kiorex/contracts";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { FakeFeed } from "./fake-reference-feed";
import { ReferenceSyncService } from "../src/modules/catalogue/reference/reference-sync";

/** LOINC based reference tests (ADR-063): signed pull into a read-only mirror, adopt, link, changes. Every row is SYNTHETIC and labelled TEST. */
const test = (code: string, o: { nameEn?: string; nameAr?: string | null; payload?: Record<string, unknown>; status?: "ACTIVE" | "WITHDRAWN" } = {}) => ({
  itemKey: code, code, nameEn: o.nameEn ?? `TEST analyte ${code}`, nameAr: o.nameAr ?? null, ...(o.status ? { status: o.status } : {}),
  payload: { loincNum: code, longCommonName: o.nameEn ?? `TEST analyte ${code}`, component: `TEST COMPONENT ${code}`, system: "Ser/Plas", scale: "Qn", class: "CHEM", exampleUcumUnits: "mg/dL", loincStatus: "ACTIVE", loincVersion: "TEST 0.0", ...(o.payload ?? {}) },
});

describe("reference tests (LOINC) in Kiorly Lab", () => {
  let t: TestApp, a: Lab, b: Lab; const feed = new FakeFeed("LAB_LOINC");
  before(async () => {
    await feed.start(); feed.env(); t = await bootApp(); a = await makeLab(t); b = await makeLab(t);
    await t.prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe(`SET LOCAL kiorly.reference_sync = 'on'`); await tx.$executeRawUnsafe(`TRUNCATE "ReferenceLabTest"`); await tx.$executeRawUnsafe(`DELETE FROM "ReferenceCatalogueState"`); });
  });
  after(async () => { await t.close(); await feed.stop(); });
  const sync = () => t.app.get(ReferenceSyncService).syncOnce("schedule");
  const reset = () => t.prisma.$executeRawUnsafe(`UPDATE "ReferenceCatalogueState" SET "lastAttemptAt" = NULL`);
  const get = async (path: string, lab = a) => (await call(t, "GET", `/catalogue/reference${path}`, { token: lab.tokens.OWNER })).body;
  const adopt = (key: string, body: object, lab = a, role: "OWNER" | "TECHNOLOGIST" = "OWNER") => call(t, "POST", `/catalogue/reference/tests/${key}/adopt`, { token: lab.tokens[role], body });

  it("empty first: the LOINC notice is there even before any data, and the list says it is empty", async () => {
    assert.equal((await sync()).status, "unchanged");
    const s = await get("/status"); assert.equal(s.empty, true); assert.equal(s.configured, true); assert.equal(s.lastStatus, "OK"); assert.equal(s.attributionText.startsWith("This material contains content from LOINC"), true); assert.equal(s.loincNotice, LOINC_REQUIRED_NOTICE);
    assert.deepEqual((await get("/tests")).items, []);
  });

  it("sync fills a read-only mirror; every lab sees the same list with the release, source and as-of; nobody can write it", async () => {
    feed.publish([test("990011-9", { nameAr: "اختبار تحليل أ" }), test("990021-8", { nameEn: "TEST hemoglobin like B", payload: { class: "HEM/BC", system: "Bld", exampleUcumUnits: "g/dL" } }), test("990031-7", { payload: { loincStatus: "DEPRECATED" } }), test("990041-6", { payload: { class: "SURVEY.TEST", externalCopyrightNotice: "TEST third-party notice" } })]);
    assert.equal((await sync()).status, "updated");
    const s = await get("/status"); assert.equal(s.itemCount, 4); assert.equal(s.loincVersion, "TEST 0.0"); assert.equal(s.asOf, "2026-11-01");
    for (const lab of [a, b]) { const l = await get("/tests", lab); assert.equal(l.items.length, 3, "deprecated codes are hidden by default"); assert.equal(l.items[0].loincVersion, "TEST 0.0"); }
    assert.equal((await get("/tests?deprecated=true")).items.length, 4);
    assert.equal((await call(t, "GET", "/catalogue/reference/tests")).status, 401);
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) assert.ok([404, 405].includes((await call(t, m, "/catalogue/reference/tests/990011-9", { token: a.tokens.OWNER, body: { nameEn: "x" } })).status), m);
    await assert.rejects(t.prisma.$executeRawUnsafe(`UPDATE "ReferenceLabTest" SET "nameEn" = 'hacked'`), /read-only/);
    await assert.rejects(t.prisma.$executeRawUnsafe(`DELETE FROM "ReferenceLabTest"`), /read-only/);
    await assert.rejects(t.prisma.$executeRawUnsafe(`TRUNCATE "ReferenceLabTest"`), /read-only/);
  });

  it("search is Arabic aware, filtered and keyset paginated; third-party copyright notices travel with the code", async () => {
    assert.deepEqual((await get(`/tests?q=${encodeURIComponent("تحليل")}`)).items.map((x: any) => x.itemKey), ["990011-9"]);
    assert.deepEqual((await get("/tests?class=HEM/BC")).items.map((x: any) => x.itemKey), ["990021-8"]);
    assert.deepEqual((await get("/tests?q=990041-6")).items.map((x: any) => x.externalCopyrightNotice), ["TEST third-party notice"]);
    const p1 = await get("/tests?limit=2"); assert.ok(p1.nextCursor); const p2 = await get(`/tests?limit=2&cursor=${p1.nextCursor}`); assert.equal(p1.items.length + p2.items.length, 3);
    assert.equal((await call(t, "GET", "/catalogue/reference/tests?cursor=!!", { token: a.tokens.OWNER })).status, 400);
    const f = await get("/facets"); assert.deepEqual(f.class.sort(), ["CHEM", "HEM/BC", "SURVEY.TEST"]);
  });

  it("a failed or tampered sync keeps the previous version in place", async () => {
    feed.publish([test("990051-5")]); await reset();
    for (const [setup, undo] of [[() => { feed.down = true; }, () => { feed.down = false; }], [() => { feed.tamper = true; }, () => { feed.tamper = false; }], [() => { feed.wrongSecret = true; }, () => { feed.wrongSecret = false; }]] as const) {
      setup(); const r = await sync(); undo(); assert.equal(r.status, "failed"); await reset();
    }
    const s = await get("/status"); assert.equal(s.lastStatus, "FAILED"); assert.equal(s.snapshotSeq, 1); assert.equal((await get("/tests?deprecated=true")).items.length, 4);
    assert.equal((await sync()).status, "updated"); assert.equal((await get("/status")).lastStatus, "OK");
  });

  it("adopt: the lab keeps its own code, price, specimen and turnaround; the standard supplies the LOINC identity; no interval, result or stock is invented", async () => {
    assert.equal((await adopt("990011-9", { specimenType: "Serum" })).status, 400, "price is the lab's and required");
    assert.equal((await adopt("990011-9", { specimenType: "Serum", price: 40 }, a, "TECHNOLOGIST")).status, 403);
    const r = await adopt("990011-9", { specimenType: "Serum", price: 42.5, tatMinutes: 120, unit: "mg/dL", code: "tst-a" });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.code, "TST-A"); assert.equal(r.body.loincCode, "990011-9"); assert.equal(r.body.referenceItemId, "990011-9"); assert.equal(r.body.referenceVersionAtAdoption, 1);
    assert.equal(r.body.nameAr, "اختبار تحليل أ"); assert.equal(r.body.section, "CHEMISTRY", "suggested from the class"); assert.equal(Number(r.body.price), 42.5); assert.equal(r.body.tatMinutes, 120);
    assert.equal(r.body.analytes.length, 1); assert.equal(r.body.analytes[0].analyte.unit, "mg/dL"); assert.equal(r.body.analytes[0].analyte.loincCode, "990011-9");
    assert.equal(await t.prisma.referenceInterval.count({ where: { orgId: a.orgId, analyte: { loincCode: "990011-9" } } }), 0, "reference intervals are never copied");
    assert.equal(await t.prisma.priceListItem.count({ where: { orgId: a.orgId, testId: r.body.id } }), 1, "the lab's own price entered its price list");
    assert.equal((await adopt("990011-9", { specimenType: "Serum", price: 1, code: "TST-A2" })).body.code, "ALREADY_ADOPTED");
    assert.equal((await adopt("990011-9", { specimenType: "Serum", price: 1 }, b)).status, 201, "another lab adopts independently");
    assert.equal((await get("/tests?adopted=true")).items.map((x: any) => x.itemKey).join(), "990011-9");
    assert.equal((await adopt("990031-7", { specimenType: "Urine", price: 1 })).status, 409, "deprecated code refused");
    assert.equal((await adopt("NOPE", { specimenType: "Serum", price: 1 })).status, 404);
    assert.equal((await adopt("990021-8", { specimenType: "Blood", price: 1, code: "TST-A" })).body.code, "TEST_CODE_EXISTS");
    const linked = await adopt("990021-8", { specimenType: "Blood", price: 9, code: "TST-B", analyteCodes: ["HB"] }); assert.equal(linked.status, 201); assert.equal(linked.body.analytes[0].analyte.code, "HB");
  });

  it("the standard's code is locked on an adopted test; the lab's own fields stay editable; own tests are unchanged", async () => {
    const test = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "TST-A" } });
    const put = (body: object) => call(t, "PUT", `/catalogue/tests/${test.id}`, { token: a.tokens.OWNER, body });
    const locked = await put({ loincCode: "2345-7" }); assert.equal(locked.status, 403); assert.equal(locked.body.code, "LOINC_LOCKED");
    assert.equal((await put({ nameEn: "Our own wording", tatMinutes: 90, price: 55 })).status, 200);
    const after = await t.prisma.testDefinition.findUniqueOrThrow({ where: { id: test.id } }); assert.equal(after.nameEn, "Our own wording"); assert.equal(after.referenceItemId, "990011-9");
    const own = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "GLU" } });
    assert.equal((await call(t, "PUT", `/catalogue/tests/${own.id}`, { token: a.tokens.OWNER, body: { loincCode: "2345-8" } })).body.code, "BAD_LOINC", "check digit");
    assert.equal((await call(t, "PUT", `/catalogue/tests/${own.id}`, { token: a.tokens.OWNER, body: { loincCode: "2345-7" } })).status, 200, "a lab may record its own code");
    assert.equal((await t.prisma.testDefinition.findUniqueOrThrow({ where: { id: own.id } })).referenceItemId, null, "typing a code links nothing");
  });

  it("suggest and link: a person links an own test to a list entry; nothing of the lab's changes", async () => {
    const glu = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "GLU" } });
    feed.publish([test("990061-4", { nameEn: `TEST ${glu.nameEn} in Serum`, payload: { system: glu.specimenType } })]); await reset(); await sync();
    const s = await get(`/suggest?testId=${glu.id}`); assert.ok(s.items.length > 0); assert.equal(s.items[0].itemKey, "990061-4", "same specimen and similar name first");
    const before = await t.prisma.testDefinition.findUniqueOrThrow({ where: { id: glu.id } });
    const link = (testId: string, itemKey: string, lab = a) => call(t, "POST", "/catalogue/reference/link", { token: lab.tokens.OWNER, body: { testId, itemKey } });
    assert.equal((await call(t, "POST", "/catalogue/reference/link", { token: a.tokens.TECHNOLOGIST, body: { testId: glu.id, itemKey: "990061-4" } })).status, 403);
    assert.equal((await link(glu.id, "990061-4")).status, 200);
    const linked = await t.prisma.testDefinition.findUniqueOrThrow({ where: { id: glu.id } });
    assert.equal(linked.referenceItemId, "990061-4"); assert.equal(linked.loincCode, "990061-4"); assert.equal(linked.nameEn, before.nameEn); assert.equal(String(linked.price), String(before.price)); assert.equal(linked.specimenType, before.specimenType);
    assert.equal((await link(glu.id, "990061-4")).body.code, "ALREADY_LINKED");
    const other = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "CBC" } });
    assert.equal((await link(other.id, "990061-4")).body.code, "ALREADY_ADOPTED");
    assert.equal((await link(glu.id, "990031-7", b)).status, 404, "another lab's test is not reachable");
  });

  it("a changed, deprecated or withdrawn code is flagged on the lab's test; acknowledging moves only the recorded version", async () => {
    feed.publish([test("990011-9", { nameAr: "اختبار تحليل أ", nameEn: "TEST analyte 990011-9 RENAMED" }), test("990021-8", { payload: { loincStatus: "DEPRECATED", class: "HEM/BC", system: "Bld" } })]); await reset(); await sync();
    const ch = await get("/changes");
    const c1 = ch.items.find((x: any) => x.itemKey === "990011-9"); assert.equal(c1.currentVersion, 2); assert.equal(c1.adoptedVersion, 1);
    assert.equal(ch.items.find((x: any) => x.itemKey === "990021-8").deprecated, true);
    const tdef = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, referenceItemId: "990011-9" } }); const before = { ...tdef };
    assert.equal((await call(t, "POST", `/catalogue/reference/changes/${tdef.id}/acknowledge`, { token: a.tokens.OWNER })).status, 200);
    const after = await t.prisma.testDefinition.findUniqueOrThrow({ where: { id: tdef.id } });
    assert.equal(after.referenceVersionAtAdoption, 2); assert.equal(after.nameEn, before.nameEn, "the lab's wording is never rewritten"); assert.equal(String(after.price), String(before.price));
  });

  it("manual sync is throttled; an unconfigured product keeps its list and says so", async () => {
    await t.prisma.$executeRawUnsafe(`UPDATE "ReferenceCatalogueState" SET "lastAttemptAt" = now()`);
    assert.equal((await call(t, "POST", "/catalogue/reference/sync", { token: a.tokens.OWNER })).body.status, "throttled");
    assert.equal((await call(t, "POST", "/catalogue/reference/sync", { token: a.tokens.TECHNOLOGIST })).status, 403);
    const saved = process.env.KIOREX_PRODUCT_SECRET; delete process.env.KIOREX_PRODUCT_SECRET;
    try { assert.equal((await t.app.get(ReferenceSyncService).syncOnce("schedule")).status, "not-configured"); assert.equal((await get("/status")).configured, false); assert.ok((await get("/tests")).items.length > 0); } finally { process.env.KIOREX_PRODUCT_SECRET = saved; }
  });

  it("syncs with its DEDICATED reference feed credential when the product has no product key; the plan-price pair is never used; with neither it is not configured", async () => {
    feed.publish([test("990071-3")]); await reset();
    feed.envClient();
    try { const r = await sync(); assert.equal(r.status, "updated"); assert.equal((await get("/tests?q=990071-3")).items.length, 1, "pulled with the dedicated reference feed credential");
      feed.wrongSecret = true; await reset(); feed.publish([test("990081-2")]); assert.equal((await sync()).status, "failed"); feed.wrongSecret = false;
      delete process.env.KIOREX_REFERENCE_FEED_CLIENT_SECRET; assert.equal((await t.app.get(ReferenceSyncService).syncOnce("schedule")).status, "not-configured");
      process.env.KIOREX_PLANS_ADMIN_CLIENT_KEY = feed.clientKey; process.env.KIOREX_PLANS_ADMIN_CLIENT_SECRET = feed.clientSecret; assert.equal((await t.app.get(ReferenceSyncService).syncOnce("schedule")).status, "not-configured", "no fallback to the plan-price pair");
    } finally { delete process.env.KIOREX_PLANS_ADMIN_CLIENT_KEY; delete process.env.KIOREX_PLANS_ADMIN_CLIENT_SECRET; delete process.env.KIOREX_REFERENCE_FEED_CLIENT_KEY; delete process.env.KIOREX_REFERENCE_FEED_CLIENT_SECRET; feed.env(); }
  });
});
