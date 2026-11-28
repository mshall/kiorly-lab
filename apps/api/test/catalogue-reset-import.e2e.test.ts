import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { writeXlsx } from "../src/modules/catalogue/bulk/xlsx";

/** Reset (soft delete, 30 day undo) and import (CSV / Excel) of a lab's OWN test catalogue: tenant isolation, permissions, audit, rate limits, open orders, idempotency, atomicity. */
describe("catalogue reset and import", () => {
  let t: TestApp, a: Lab, b: Lab;
  before(async () => { process.env.CATALOGUE_RATE_SCALE = "50"; t = await bootApp(); a = await makeLab(t); b = await makeLab(t); });
  after(async () => { delete process.env.CATALOGUE_RATE_SCALE; await t.close(); });

  const owner = (l = a) => l.tokens.OWNER;
  const counts = async (orgId: string) => ({
    tests: await t.prisma.testDefinition.count({ where: { orgId, archivedAt: null } }), archived: await t.prisma.testDefinition.count({ where: { orgId, archivedAt: { not: null } } }),
    panels: await t.prisma.testPackage.count({ where: { orgId, archivedAt: null } }), prices: await t.prisma.priceListItem.count({ where: { orgId, effectiveTo: null } }),
    analytes: await t.prisma.analyte.count({ where: { orgId } }), intervals: await t.prisma.referenceInterval.count({ where: { orgId } }), orders: await t.prisma.labOrder.count({ where: { orgId } }),
  });
  const b64 = (s: string | Uint8Array) => Buffer.from(typeof s === "string" ? new TextEncoder().encode(s) : s).toString("base64");
  const upload = (l: Lab, name: string, content: string | Uint8Array, role: "OWNER" | "BRANCH_MANAGER" = "OWNER") => call(t, "POST", "/catalogue/bulk-import/runs", { token: l.tokens[role], body: { filename: name, contentBase64: b64(content) } });
  const preview = (l: Lab, id: string, mode: string, mapping?: object, role: "OWNER" | "BRANCH_MANAGER" = "OWNER") => call(t, "POST", `/catalogue/bulk-import/runs/${id}/preview`, { token: l.tokens[role], body: { mode, ...(mapping ? { mapping } : {}) } });
  const apply = (l: Lab, id: string, body: object, headers: Record<string, string> = {}, role: "OWNER" | "BRANCH_MANAGER" = "OWNER") => call(t, "POST", `/catalogue/bulk-import/runs/${id}/apply`, { token: l.tokens[role], body, headers });
  const CSV = "code,name_en,name_ar,loinc,specimen,unit,price,turnaround_minutes\nIMP1,Import one,اختبار واحد,2345-7,Serum,mg/dL,45.5,90\nIMP2,Import two,,,Whole blood,,20,\n";

  it("import is private to the lab, never copies reference intervals, and reuses nothing from other labs", async () => {
    const before_ = await counts(b.orgId);
    const up = await upload(a, "tests.csv", CSV); assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.rows, 2); assert.deepEqual(up.body.missing, []);
    const pv = await preview(a, up.body.runId, "ADD_ONLY"); assert.equal(pv.status, 201, JSON.stringify(pv.body));
    assert.equal(pv.body.summary.create, 2); assert.equal(pv.body.summary.errors, 0);
    assert.equal((await counts(a.orgId)).tests, before_.tests, "a dry run changes nothing");
    const intervalsBefore = (await counts(a.orgId)).intervals;
    const ap = await apply(a, up.body.runId, { previewHash: pv.body.hash }); assert.equal(ap.status, 201, JSON.stringify(ap.body));
    assert.equal(ap.body.created, 2); assert.equal(ap.body.replayed, false);
    const t1 = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "IMP1" }, include: { analytes: { include: { analyte: true } } } });
    assert.equal(Number(t1.price), 45.5); assert.equal(t1.loincCode, "2345-7"); assert.equal(t1.tatMinutes, 90); assert.equal(t1.nameAr, "اختبار واحد"); assert.equal(t1.referenceItemId, null); assert.equal(t1.analytes.length, 1); assert.equal(t1.analytes[0]!.analyte.unit, "mg/dL");
    assert.ok(await t.prisma.priceListItem.findFirst({ where: { orgId: a.orgId, testId: t1.id, effectiveTo: null } }), "price row in the lab's own list");
    assert.equal((await counts(a.orgId)).intervals, intervalsBefore, "no reference interval is created");
    assert.equal(await t.prisma.referenceInterval.count({ where: { analyteId: t1.analytes[0]!.analyteId } }), 0);
    assert.deepEqual(await counts(b.orgId), before_, "another lab is untouched");
    assert.equal(await t.prisma.testDefinition.count({ where: { orgId: b.orgId, code: "IMP1" } }), 0);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: a.orgId, action: "catalogue.import.apply", entityId: up.body.runId } }));
  });

  it("idempotent: the same apply replays, the same file again changes nothing, add-only never overwrites", async () => {
    const up = await upload(a, "tests.csv", CSV); const pv = await preview(a, up.body.runId, "ADD_ONLY");
    assert.equal(pv.body.summary.create, 0); assert.equal(pv.body.summary.skip, 2);
    const first = await apply(a, up.body.runId, { previewHash: pv.body.hash }, { "idempotency-key": "k-1" }); assert.equal(first.status, 201); assert.equal(first.body.created, 0);
    const again = await apply(a, up.body.runId, { previewHash: pv.body.hash }, { "idempotency-key": "k-1" }); assert.deepEqual(again.body, first.body);
    const noKey = await apply(a, up.body.runId, { previewHash: pv.body.hash }); assert.equal(noKey.status, 201); assert.equal(noKey.body.replayed, true);
    assert.equal(await t.prisma.testDefinition.count({ where: { orgId: a.orgId, code: "IMP1", archivedAt: null } }), 1);
    const changed = "code,name_en,specimen,price\nIMP1,Renamed,Serum,99\n";
    const up2 = await upload(a, "c.csv", changed); const pv2 = await preview(a, up2.body.runId, "ADD_ONLY");
    await apply(a, up2.body.runId, { previewHash: pv2.body.hash });
    assert.equal((await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "IMP1" } })).nameEn, "Import one");
  });

  it("update by code: versioned price, changed fields only, empty cells keep values; a stale preview is refused", async () => {
    const csv = "code,name_en,specimen,price,unit\nIMP1,Import one v2,Serum,60,g/L\nIMP2,Import two,Whole blood,20,\nIMP3,Brand new,Serum,5,\n";
    const up = await upload(a, "u.csv", csv); const pv = await preview(a, up.body.runId, "UPDATE");
    assert.equal(pv.status, 201, JSON.stringify(pv.body)); assert.deepEqual([pv.body.summary.update, pv.body.summary.unchanged, pv.body.summary.create], [1, 1, 1]);
    // the lab changes the catalogue after the dry run: the confirm is refused as stale
    await call(t, "POST", "/catalogue/tests", { token: owner(), body: { code: "RACE1", nameEn: "Race", specimenType: "Serum", price: 1, analyteCodes: ["GLU"] } });
    const stale = await apply(a, up.body.runId, { previewHash: pv.body.hash }); assert.equal(stale.status, 409); assert.equal(stale.body.code, "STALE_PREVIEW");
    const pv2 = await preview(a, up.body.runId, "UPDATE");
    const ap = await apply(a, up.body.runId, { previewHash: pv2.body.hash }); assert.equal(ap.status, 201, JSON.stringify(ap.body)); assert.equal(ap.body.updated, 1); assert.equal(ap.body.created, 1);
    const t1 = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "IMP1" }, include: { analytes: { include: { analyte: true } } } });
    assert.equal(Number(t1.price), 60); assert.equal(t1.analytes[0]!.analyte.unit, "g/L"); assert.equal(t1.nameAr, "اختبار واحد", "an empty or unmapped cell never blanks a value");
    const hist = await t.prisma.priceListItem.findMany({ where: { orgId: a.orgId, testId: t1.id }, orderBy: { version: "asc" } });
    assert.deepEqual(hist.map((h) => [Number(h.amount), h.version, h.effectiveTo !== null]), [[45.5, 1, true], [60, 2, false]]);
  });

  it("per row errors, error report CSV, all or nothing unless the valid rows are chosen; mapping with own headers", async () => {
    const csv = "رمز;الاسم;العينة;السعر\nOK1;Fine;Serum;10\nBAD 1;Bad code;Serum;10\nOK2;;Serum;10\nOK3;Neg;Serum;-4\n";
    const up = await upload(a, "ar.csv", csv); assert.equal(up.body.mapping.code, 0, "Arabic headers are auto-detected");
    const pv = await preview(a, up.body.runId, "ADD_ONLY"); assert.equal(pv.status, 201, JSON.stringify(pv.body));
    assert.equal(pv.body.summary.errors, 3); assert.equal(pv.body.summary.create, 1);
    assert.deepEqual(pv.body.issues.filter((i: any) => i.level === "error").map((i: any) => [i.row, i.code]), [[3, "CODE_INVALID"], [4, "NAME_REQUIRED"], [5, "PRICE_NEGATIVE"]]);
    const rep = await call(t, "GET", `/catalogue/bulk-import/runs/${up.body.runId}/errors.csv`, { token: owner() });
    assert.equal(rep.status, 200); assert.match(rep.headers.get("content-type") ?? "", /text\/csv/); assert.match(String(rep.body), /^﻿row,severity,field,code,problem,/); assert.match(String(rep.body), /CODE_INVALID/);
    const refuse = await apply(a, up.body.runId, { previewHash: pv.body.hash }); assert.equal(refuse.status, 422); assert.equal(refuse.body.code, "IMPORT_INVALID");
    assert.equal(await t.prisma.testDefinition.count({ where: { orgId: a.orgId, code: "OK1" } }), 0, "atomic: nothing written");
    const ok = await apply(a, up.body.runId, { previewHash: pv.body.hash, skipInvalid: true }); assert.equal(ok.status, 201); assert.equal(ok.body.created, 1); assert.equal(ok.body.skippedInvalid, 3);
    const rows = await call(t, "GET", `/catalogue/bulk-import/runs/${up.body.runId}/rows?filter=errors`, { token: owner() }); assert.equal(rows.body.total, 3);
  });

  it("Excel (.xlsx) is read like CSV; the template downloads as csv and xlsx and round trips; bad files are refused", async () => {
    const x = writeXlsx([{ name: "T", rows: [["Code", "Test Name", "Sample", "Price", "TAT"], ["XL1", "اختبار إكسل", "Serum", 15, "2h"]] }]);
    const up = await upload(a, "t.xlsx", x); assert.equal(up.status, 201, JSON.stringify(up.body)); assert.equal(up.body.format, "xlsx");
    const pv = await preview(a, up.body.runId, "ADD_ONLY"); assert.equal(pv.body.summary.create, 1);
    await apply(a, up.body.runId, { previewHash: pv.body.hash });
    const row = await t.prisma.testDefinition.findFirstOrThrow({ where: { orgId: a.orgId, code: "XL1" } }); assert.equal(row.tatMinutes, 120); assert.equal(row.nameEn, "اختبار إكسل");
    const tc = await call(t, "GET", "/catalogue/bulk-import/template.csv", { token: owner() }); assert.equal(tc.status, 200); assert.match(String(tc.body), /^﻿code,name_en,/);
    const tx = await call(t, "GET", "/catalogue/bulk-import/template.xlsx", { token: owner() }); assert.equal(tx.status, 200); assert.equal(tx.raw[0], 0x50);
    const tu = await upload(a, "tpl.xlsx", tx.raw); const tp = await preview(a, tu.body.runId, "ADD_ONLY"); assert.equal(tp.body.summary.errors, 2, "the template's example rows are refused until deleted"); assert.ok(tp.body.issues.every((i: any) => i.code === "EXAMPLE_ROW"));
    assert.equal((await upload(a, "x.xls", "x")).status, 415); assert.equal((await upload(a, "x.csv", "")).status, 400); assert.equal((await upload(a, "x.pdf", "x")).status, 415);
    assert.equal((await call(t, "POST", "/catalogue/bulk-import/runs", { token: owner(), body: { filename: "a.csv", contentBase64: "A".repeat(4_300_000) } })).status, 413);
  });

  it("another lab cannot see, preview, apply or download a run of this lab", async () => {
    const up = await upload(a, "p.csv", CSV);
    for (const [m, p] of [["POST", `/catalogue/bulk-import/runs/${up.body.runId}/preview`], ["POST", `/catalogue/bulk-import/runs/${up.body.runId}/apply`], ["GET", `/catalogue/bulk-import/runs/${up.body.runId}`], ["GET", `/catalogue/bulk-import/runs/${up.body.runId}/errors.csv`]] as const) {
      assert.equal((await call(t, m, p, { token: owner(b), body: m === "POST" ? (p.endsWith("/apply") ? { previewHash: "0".repeat(64) } : { mode: "ADD_ONLY" }) : undefined })).status, 404, p);
    }
  });

  it("reset: permission gated, name or word required, nothing deleted, audit, other labs and the reference list untouched, undo restores", async () => {
    const orderRes = await call(t, "POST", "/orders", { token: a.tokens.RECEPTION, body: { patient: { fullName: "Keep Me", phone: "+201000000777", dateOfBirth: "1990-01-01", sex: "F" }, identifiersChecked: ["phone", "dateOfBirth"], consentChannels: ["PRINTED"], testCodes: ["GLU"] } });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.body));
    const reference = await t.prisma.referenceLabTest.count();
    const bBefore = await counts(b.orgId);
    for (const role of ["BRANCH_MANAGER", "RECEPTION", "TECHNOLOGIST", "FINANCE", "SUPERVISOR"] as const) {
      assert.equal((await call(t, "GET", "/catalogue/reset/summary", { token: a.tokens[role] })).status, 403, role);
      assert.equal((await call(t, "POST", "/catalogue/reset", { token: a.tokens[role], body: { confirmText: "RESET" } })).status, 403, role);
    }
    assert.equal((await call(t, "POST", "/catalogue/reset", { body: { confirmText: "RESET" } })).status, 401);
    const s = await call(t, "GET", "/catalogue/reset/summary", { token: owner() }); assert.equal(s.status, 200);
    const live = await counts(a.orgId);
    assert.equal(s.body.remove.tests, live.tests); assert.equal(s.body.remove.panels, live.panels); assert.ok(s.body.remove.prices >= live.tests); assert.equal(s.body.keep.orders, 1); assert.equal(s.body.openOrders.count, 1); assert.equal(s.body.confirmName, `Test ${a.slug}`);
    // wrong confirmation
    assert.equal((await call(t, "POST", "/catalogue/reset", { token: owner(), body: { confirmText: "nope" } })).body.code, "CONFIRMATION_MISMATCH");
    // open orders need an explicit acknowledgement
    const blocked = await call(t, "POST", "/catalogue/reset", { token: owner(), body: { confirmText: "RESET" } }); assert.equal(blocked.status, 409); assert.equal(blocked.body.code, "OPEN_ORDERS_REFERENCE_TESTS"); assert.equal(blocked.body.openOrders, 1);
    assert.equal((await counts(a.orgId)).tests, live.tests);
    const r = await call(t, "POST", "/catalogue/reset", { token: owner(), body: { confirmText: s.body.confirmName.toLowerCase(), acknowledgeOpenOrders: true }, headers: { "idempotency-key": "reset-1" } });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.counts.tests, live.tests); assert.equal(r.body.counts.openOrders, 1);
    const replay = await call(t, "POST", "/catalogue/reset", { token: owner(), body: { confirmText: "RESET", acknowledgeOpenOrders: true }, headers: { "idempotency-key": "reset-1" } }); assert.equal(replay.body.batchId, r.body.batchId, "idempotent replay");
    const after_ = await counts(a.orgId);
    assert.equal(after_.tests, 0); assert.equal(after_.panels, 0); assert.equal(after_.archived, live.tests); assert.equal(after_.prices, 0);
    assert.equal(after_.analytes, live.analytes, "result fields and their reference intervals are kept"); assert.equal(after_.intervals, live.intervals); assert.equal(after_.orders, 1);
    assert.deepEqual(await counts(b.orgId), bBefore, "other labs untouched"); assert.equal(await t.prisma.referenceLabTest.count(), reference, "the reference list is untouched");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: a.orgId, action: "catalogue.reset", entityId: r.body.batchId } }));
    // the order keeps working with its archived test; the catalogue lists are empty; new orders cannot use archived tests
    assert.equal((await call(t, "GET", `/orders/${orderRes.body.id}`, { token: a.tokens.RECEPTION })).status, 200);
    assert.equal((await call(t, "GET", "/catalogue/tests?active=false", { token: owner() })).body.length, 0);
    assert.equal((await call(t, "POST", "/orders", { token: a.tokens.RECEPTION, body: { patient: { fullName: "New" }, testCodes: ["GLU"] } })).status, 422);
    assert.equal((await call(t, "POST", "/catalogue/reset", { token: owner(), body: { confirmText: "RESET" } })).body.code, "CATALOGUE_EMPTY");
    // the code is free again
    const re = await call(t, "POST", "/catalogue/tests", { token: owner(), body: { code: "GLU", nameEn: "Glucose again", specimenType: "Serum", price: 7, analyteCodes: ["GLU"] } }); assert.equal(re.status, 201, JSON.stringify(re.body));
    // undo conflicts: the code GLU is live again, so that test stays archived and is reported
    const u = await call(t, "POST", `/catalogue/reset/${r.body.batchId}/undo`, { token: owner() }); assert.equal(u.status, 201, JSON.stringify(u.body));
    assert.equal(u.body.skipped.tests, 1); assert.deepEqual(u.body.skipped.codes, ["GLU"]); assert.equal(u.body.restored.tests, live.tests - 1);
    assert.equal(Number((await t.prisma.priceListItem.count({ where: { orgId: a.orgId, effectiveTo: null, testId: { not: null } } }))) >= live.tests - 1, true);
    assert.equal((await call(t, "POST", `/catalogue/reset/${r.body.batchId}/undo`, { token: owner() })).body.code, "ALREADY_UNDONE");
    assert.equal((await call(t, "POST", `/catalogue/reset/${r.body.batchId}/undo`, { token: owner(b) })).status, 404);
    assert.deepEqual(await counts(b.orgId), bBefore);
  });

  it("the undo window ends after 30 days; expired batches cannot be restored", async () => {
    const l = await makeLab(t);
    const r = await call(t, "POST", "/catalogue/reset", { token: owner(l), body: { confirmText: "RESET" } }); assert.equal(r.status, 201);
    const days = (new Date(r.body.undoableUntil).getTime() - Date.now()) / 86_400_000; assert.ok(days > 29.9 && days <= 30);
    await t.prisma.catalogueArchiveBatch.update({ where: { id: r.body.batchId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await call(t, "POST", `/catalogue/reset/${r.body.batchId}/undo`, { token: owner(l) })).status, 410);
    assert.equal((await call(t, "GET", "/catalogue/reset/summary", { token: owner(l) })).body.undo, null);
  });

  it("backup CSV is the live catalogue, sanitised for spreadsheets, importable by the import, and audited", async () => {
    const l = await makeLab(t);
    await call(t, "POST", "/catalogue/tests", { token: owner(l), body: { code: "EVIL", nameEn: "=HYPERLINK(\"x\")", nameAr: "اختبار", specimenType: "Serum", price: 3, analyteCodes: ["GLU"] } });
    const c = await call(t, "GET", "/catalogue/reset/backup.csv?kind=tests", { token: owner(l) }); assert.equal(c.status, 200); assert.match(c.headers.get("content-disposition") ?? "", /catalogue-backup-tests\.csv/);
    const text = String(c.body); assert.match(text, /^﻿code,name_en,name_ar,loinc,specimen,unit,price,/); assert.match(text, /'=HYPERLINK/); assert.match(text, /اختبار/);
    const up = await upload(l, "backup.csv", text); assert.deepEqual(up.body.missing, []);
    const p = await call(t, "GET", "/catalogue/reset/backup.csv?kind=panels", { token: owner(l) }); assert.match(String(p.body), /panel_code,name_en,name_ar,price,tests/);
    assert.equal((await call(t, "GET", "/catalogue/reset/backup.csv", { token: l.tokens.RECEPTION })).status, 403);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: l.orgId, action: "catalogue.backup.download" } }));
  });

  it("replace after reset: archives the old catalogue and creates the file's rows in one transaction; undo brings the old one back", async () => {
    const l = await makeLab(t); const old = await counts(l.orgId);
    const up = await upload(l, "r.csv", "code,name_en,specimen,price\nGLU,New glucose,Serum,9\nNEW1,New one,Serum,8\n");
    assert.equal((await preview(l, up.body.runId, "REPLACE", undefined, "BRANCH_MANAGER")).status, 403, "branch managers can import but not replace");
    const pv = await preview(l, up.body.runId, "REPLACE"); assert.equal(pv.status, 201); assert.equal(pv.body.replace.archiveTests, old.tests); assert.equal(pv.body.summary.create, 2);
    assert.equal((await apply(l, up.body.runId, { previewHash: pv.body.hash })).body.code, "CONFIRMATION_MISMATCH");
    const ap = await apply(l, up.body.runId, { previewHash: pv.body.hash, confirmText: "RESET" }); assert.equal(ap.status, 201, JSON.stringify(ap.body));
    assert.equal(ap.body.archived.tests, old.tests); assert.equal(ap.body.created, 2);
    let now = await counts(l.orgId); assert.equal(now.tests, 2); assert.equal(now.archived, old.tests);
    const u = await call(t, "POST", `/catalogue/reset/${ap.body.batchId}/undo`, { token: owner(l) }); assert.equal(u.status, 201, JSON.stringify(u.body)); assert.equal(u.body.skipped.tests, 0);
    now = await counts(l.orgId); assert.equal(now.tests, old.tests); assert.equal(now.panels, old.panels);
    assert.equal(await t.prisma.testDefinition.count({ where: { orgId: l.orgId, code: "NEW1", archivedAt: null } }), 0);
  });

  it("a failing apply leaves nothing behind (atomic) and the run can be retried", async () => {
    const l = await makeLab(t);
    const up = await upload(l, "f.csv", "code,name_en,specimen,price\nATOM1,One,Serum,1\nATOM2,Two,Serum,2\n"); const pv = await preview(l, up.body.runId, "ADD_ONLY");
    // a concurrent creation of ATOM2 between preview and apply makes the unique index fail inside the transaction
    await t.prisma.testDefinition.create({ data: { orgId: l.orgId, code: "ATOM2", nameEn: "x", specimenType: "Serum" } });
    const r = await apply(l, up.body.runId, { previewHash: pv.body.hash }); assert.equal(r.status, 409);
    assert.equal(await t.prisma.testDefinition.count({ where: { orgId: l.orgId, code: "ATOM1" } }), 0);
    assert.equal((await call(t, "GET", `/catalogue/bulk-import/runs/${up.body.runId}`, { token: owner(l) })).body.status, "PREVIEWED");
  });

  it("rate limits: reset and apply are throttled per lab", async () => {
    process.env.CATALOGUE_RATE_SCALE = "1";
    try {
      const l = await makeLab(t); let last = 0;
      for (let i = 0; i < 5; i++) last = (await call(t, "POST", "/catalogue/reset", { token: owner(l), body: { confirmText: "wrong" } })).status;
      assert.equal(last, 429);
      const other = await makeLab(t); assert.equal((await call(t, "POST", "/catalogue/reset", { token: owner(other), body: { confirmText: "wrong" } })).status, 400, "the limit is per lab");
    } finally { process.env.CATALOGUE_RATE_SCALE = "50"; }
  });
});
