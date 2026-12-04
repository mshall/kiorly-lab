import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { UploadScanService } from "../../../provider-ports/upload-scan.service";
import type { Prisma } from "../../../generated/prisma/client";
import type { AuthUser } from "../../../auth/auth.types";
import { hasPermission } from "../../../auth/rbac";
import { AuditService } from "../../../audit/audit.service";
import { D, type Db } from "../../../common/db";
import { IdempotencyService } from "../../../common/idempotency";
import { PrismaService } from "../../../prisma/prisma.service";
import { toCsv } from "../../business/exports.service";
import { CatalogueResetService, lockCatalogue } from "../catalogue-reset.service";
import { CatalogueService } from "../catalogue.service";
import { KERNEL_PRICE_BOOK, type PriceBookPort } from "../../../kernel-adapter/ports";
import {
  FIELDS, IMPORT_MODES, ImportFileError, LIMITS, buildPlan, detectMapping, missingMapping, readSheet, sanitiseMapping, sha256,
  type ExistingTest, type Field, type ImportMode, type Mapping, type Plan, type PlanRow, type Sheet,
} from "./import-core";
import { catalogueLimit } from "./limits";
import { writeXlsx } from "./xlsx";

export const TEMPLATE_HEADER = ["code", "name_en", "name_ar", "loinc", "specimen", "unit", "price", "turnaround_minutes", "section", "container", "volume_ml", "fasting"];
export const EXAMPLE_ROWS = [
  ["EXAMPLE-1", "Example test one (delete this row)", "مثال اختبار (احذف هذا الصف)", "", "Serum", "mg/dL", 0, 120, "CHEMISTRY", "Red top", 3, "no"],
  ["EXAMPLE-2", "Example test two (delete this row)", "", "", "Whole blood", "", 0, 60, "HEMATOLOGY", "EDTA", 3, "no"],
];
export const NOTES: (string | null)[][] = [
  ["Column", "Required", "Meaning"],
  ["code", "yes", "Your own test code, unique in your lab: letters, digits, dot, dash, underscore (at most 32). Not case sensitive."],
  ["name_en", "yes", "Test name in English (if empty, the Arabic name is used)."],
  ["name_ar", "no", "Test name in Arabic."],
  ["loinc", "no", "LOINC code like 2345-7 (the check digit is verified). It only records which standard test this is. No reference interval is ever copied from the reference list."],
  ["specimen", "yes (new tests)", "Specimen type, for example Serum or Whole blood."],
  ["unit", "no", "Unit of the result, for example mg/dL. Used for the one result field created with each new test."],
  ["price", "yes (new tests)", "Your own price as a number. Use 0 for a free test."],
  ["turnaround_minutes", "no", "Minutes (120), or a value like 2h, 90 min, 1d."],
  ["section", "no", "GENERAL, HEMATOLOGY, CHEMISTRY, IMMUNOLOGY, SEROLOGY, COAGULATION, URINALYSIS, MICROBIOLOGY, HISTOPATHOLOGY, CYTOLOGY or MOLECULAR."],
  ["container, volume_ml, fasting", "no", "Tube, volume in mL, yes or no."],
  [null, null, null],
  ["Rows whose code starts with EXAMPLE- are refused: delete them before you upload. Reference intervals are not part of this file: set them on each result field in the catalogue."],
];

const err = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) => new HttpException({ statusCode: status, code, message, ...extra }, status);

/** Import of the lab's OWN catalogue from CSV or Excel: upload, column mapping, dry run, apply (one transaction), idempotent, tenant scoped. */
@Injectable()
export class CatalogueBulkService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(UploadScanService) private readonly scan: UploadScanService,
    @Inject(CatalogueResetService) private readonly reset: CatalogueResetService,
    @Inject(IdempotencyService) private readonly idem: IdempotencyService,
    @Inject(KERNEL_PRICE_BOOK) private readonly prices: PriceBookPort,
  ) {}

  // ───────────── template ─────────────
  templateCsv(): string { return `﻿${toCsv(TEMPLATE_HEADER, EXAMPLE_ROWS)}`; }
  templateXlsx(): Uint8Array {
    return writeXlsx([
      { name: "Tests", rows: [TEMPLATE_HEADER, ...EXAMPLE_ROWS], widths: [14, 36, 30, 12, 14, 10, 10, 20, 16, 14, 11, 9] },
      { name: "Notes", rows: NOTES.map((r) => r.map((c) => c)), widths: [30, 16, 100] },
    ]);
  }

  // ───────────── upload ─────────────
  async upload(u: AuthUser, b: { filename: string; contentBase64: string }) {
    await catalogueLimit(this.prisma, u.orgId, "upload");
    if (b.contentBase64.length > Math.ceil((LIMITS.maxFileBytes * 4) / 3) + 8) throw err(413, "FILE_TOO_LARGE", `The file is larger than ${Math.round(LIMITS.maxFileBytes / 1_000_000)} MB`, { maxBytes: LIMITS.maxFileBytes });
    const buf = Buffer.from(b.contentBase64, "base64");
    await this.scan.assertClean(u, b.filename, buf); // E47: no-op while LAB_PROVIDER_MALWARE_SCAN is off; fail-closed when on
    let sheet: Sheet;
    try { sheet = readSheet(b.filename, buf); } catch (e) {
      if (e instanceof ImportFileError) throw err(e.code === "FILE_TOO_LARGE" ? 413 : e.code === "FILE_TYPE_UNSUPPORTED" ? 415 : 422, e.code, e.message, e.extra);
      throw e;
    }
    await this.prisma.catalogueImportRun.deleteMany({ where: { orgId: u.orgId, createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
    const { mapping } = detectMapping(sheet.headers);
    const digest = sha256(buf);
    const run = await this.prisma.catalogueImportRun.create({
      data: { orgId: u.orgId, actorId: u.staffId, filename: b.filename.slice(0, 200), format: sheet.format, fileSha256: digest, mode: "ADD_ONLY", mapping: mapping as Prisma.InputJsonValue, sheet: { headers: sheet.headers, rows: sheet.rows } as unknown as Prisma.InputJsonValue },
    });
    const earlier = await this.prisma.catalogueImportRun.findFirst({ where: { orgId: u.orgId, fileSha256: digest, status: "APPLIED", id: { not: run.id } }, orderBy: { appliedAt: "desc" }, select: { appliedAt: true } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.import.upload", entityType: "CatalogueImportRun", entityId: run.id, meta: { format: sheet.format, rows: sheet.rows.length } });
    return {
      runId: run.id, filename: run.filename, format: sheet.format, encoding: sheet.encoding ?? null, sheetName: sheet.sheetName ?? null, rows: sheet.rows.length, mapping, missing: missingMapping(mapping, "ADD_ONLY"),
      columns: sheet.headers.map((h, i) => ({ index: i, header: h, samples: sheet.rows.slice(0, 3).map((r) => r[i] ?? "").filter(Boolean) })),
      limits: { maxRows: LIMITS.maxRows, maxBytes: LIMITS.maxFileBytes }, sameFileAppliedBefore: earlier?.appliedAt ?? null,
    };
  }

  private async getRun(orgId: string, id: string) {
    const run = await this.prisma.catalogueImportRun.findFirst({ where: { id, orgId } });
    if (!run) throw new NotFoundException({ code: "IMPORT_RUN_NOT_FOUND" });
    return run;
  }
  private sheetOf(run: { sheet: unknown }): Sheet {
    const s = run.sheet as { headers: string[]; rows: string[][] };
    return { headers: s.headers, rows: s.rows, rowNos: s.rows.map((_r, i) => i + 2), format: "csv" };
  }

  private async existingMap(db: Db, orgId: string): Promise<Map<string, ExistingTest>> {
    const rows = await db.testDefinition.findMany({ where: { orgId, archivedAt: null }, include: { analytes: { include: { analyte: { select: { unit: true } } } } } });
    return new Map(rows.map((t) => [t.code, {
      id: t.id, code: t.code, nameEn: t.nameEn, nameAr: t.nameAr, specimenType: t.specimenType, container: t.container, volumeMl: t.volumeMl == null ? null : D(t.volumeMl), fastingRequired: t.fastingRequired, tatMinutes: t.tatMinutes,
      price: D(t.price), section: t.section, loincCode: t.loincCode, referenceItemId: t.referenceItemId, analyteCount: t.analytes.length, singleAnalyteUnit: t.analytes.length === 1 ? (t.analytes[0]!.analyte.unit ?? null) : null,
    } satisfies ExistingTest]));
  }
  private async knownLoinc(db: Db, sheet: Sheet, mapping: Mapping): Promise<Set<string> | null> {
    const loaded = await db.referenceLabTest.count({ take: 1 });
    if (!loaded || mapping.loincCode == null) return null;
    const codes = [...new Set(sheet.rows.map((r) => (r[mapping.loincCode!] ?? "").trim()).filter(Boolean))];
    if (!codes.length) return new Set();
    return new Set((await db.referenceLabTest.findMany({ where: { loincNum: { in: codes } }, select: { loincNum: true } })).map((x) => x.loincNum));
  }

  private async plan(db: Db, orgId: string, sheet: Sheet, mapping: Mapping, mode: ImportMode): Promise<Plan> {
    const existing = mode === "REPLACE" ? new Map<string, ExistingTest>() : await this.existingMap(db, orgId);
    const plan = buildPlan({ sheet, mapping, mode, existing, knownLoinc: await this.knownLoinc(db, sheet, mapping) });
    return plan;
  }

  // ───────────── preview (dry run) ─────────────
  async preview(u: AuthUser, runId: string, b: { mode: ImportMode; mapping?: Mapping }) {
    await catalogueLimit(this.prisma, u.orgId, "preview");
    if (!IMPORT_MODES.includes(b.mode)) throw new BadRequestException({ code: "MODE_INVALID" });
    if (b.mode === "REPLACE" && !hasPermission(u.role, "catalogue.reset")) throw new ForbiddenException({ code: "FORBIDDEN", message: "Only an owner or lab director can replace the catalogue" });
    const run = await this.getRun(u.orgId, runId);
    if (run.status === "APPLIED" || run.status === "APPLYING") throw new ConflictException({ code: "IMPORT_ALREADY_APPLIED", status: run.status });
    const sheet = this.sheetOf(run);
    let mapping: Mapping;
    try { mapping = sanitiseMapping(b.mapping ?? (run.mapping as Mapping), sheet.headers.length); } catch (e) { if (e instanceof ImportFileError) throw err(422, e.code, e.message, e.extra); throw e; }
    const missing = missingMapping(mapping, b.mode);
    if (missing.length) throw err(422, "MAPPING_INCOMPLETE", "Some required columns are not matched yet", { missing });
    const plan = await this.plan(this.prisma, u.orgId, sheet, mapping, b.mode);
    const issues = plan.rows.flatMap((r) => r.issues).slice(0, LIMITS.maxIssuesStored);
    const replace = b.mode === "REPLACE" ? await this.reset.summary(u.orgId) : null;
    const report = { summary: plan.summary, hash: plan.hash, rows: plan.rows, issues };
    await this.prisma.catalogueImportRun.update({ where: { id: run.id }, data: { mode: b.mode, mapping: mapping as Prisma.InputJsonValue, report: report as unknown as Prisma.InputJsonValue, status: "PREVIEWED" } });
    return {
      runId: run.id, mode: b.mode, mapping, summary: plan.summary, hash: plan.hash, issues: issues.slice(0, 200), issuesTotal: issues.length,
      rows: this.rowPage(plan.rows, "all", 0, 100),
      replace: replace ? { archiveTests: replace.remove.tests, archivePanels: replace.remove.panels, archivePrices: replace.remove.prices, openOrders: replace.openOrders.count, confirmName: replace.confirmName, confirmWord: replace.confirmWord, undoDays: replace.undoDays } : null,
    };
  }

  private rowPage(rows: PlanRow[], filter: string, offset: number, limit: number) {
    const f = filter === "errors" ? rows.filter((r) => r.action === "ERROR") : filter === "warnings" ? rows.filter((r) => r.issues.some((i) => i.level === "warning")) : filter === "changes" ? rows.filter((r) => r.action === "CREATE" || r.action === "UPDATE") : rows;
    return { total: f.length, offset, items: f.slice(offset, offset + limit) };
  }
  async rows(u: AuthUser, runId: string, q: { filter?: string; offset?: number; limit?: number }) {
    const run = await this.getRun(u.orgId, runId);
    const rep = run.report as { rows?: PlanRow[] } | null;
    if (!rep?.rows) throw new ConflictException({ code: "PREVIEW_REQUIRED" });
    return this.rowPage(rep.rows, q.filter ?? "all", Math.max(0, q.offset ?? 0), Math.min(500, Math.max(1, q.limit ?? 100)));
  }

  /** CSV with every problem of the last dry run (one line per problem) and the original cells of that row, so it can be fixed and uploaded again. */
  async errorReport(u: AuthUser, runId: string): Promise<string> {
    const run = await this.getRun(u.orgId, runId);
    const rep = run.report as { rows?: PlanRow[] } | null;
    if (!rep?.rows) throw new ConflictException({ code: "PREVIEW_REQUIRED" });
    const sheet = this.sheetOf(run);
    const out: unknown[][] = [];
    for (const r of rep.rows) for (const i of r.issues) out.push([r.row, i.level, i.field, i.code, i.message, ...(sheet.rows[r.row - 2] ?? [])]);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.import.error_report", entityType: "CatalogueImportRun", entityId: run.id, meta: { problems: out.length } });
    return `﻿${toCsv(["row", "severity", "field", "code", "problem", ...sheet.headers], out)}`;
  }

  async status(u: AuthUser, runId: string) {
    const run = await this.getRun(u.orgId, runId);
    return { runId: run.id, status: run.status, mode: run.mode, result: run.result ?? null, appliedAt: run.appliedAt, batchId: run.batchId };
  }

  // ───────────── apply ─────────────
  async apply(u: AuthUser, runId: string, b: { previewHash: string; skipInvalid?: boolean; confirmText?: string; acknowledgeOpenOrders?: boolean }, idempotencyKey?: string) {
    await catalogueLimit(this.prisma, u.orgId, "apply");
    const go = () => this.applyOnce(u, runId, b);
    return idempotencyKey ? this.idem.run(u.orgId, `catalogue.import.apply:${runId}`, idempotencyKey, go) : go();
  }

  private async applyOnce(u: AuthUser, runId: string, b: { previewHash: string; skipInvalid?: boolean; confirmText?: string; acknowledgeOpenOrders?: boolean }) {
    const run = await this.getRun(u.orgId, runId);
    if (run.status === "APPLIED") return { ...(run.result as object), runId: run.id, replayed: true };
    if (run.status === "APPLYING") throw new ConflictException({ code: "IMPORT_IN_PROGRESS" });
    if (run.status !== "PREVIEWED" || !run.report) throw new ConflictException({ code: "PREVIEW_REQUIRED", message: "Run the dry run first" });
    const stored = run.report as { hash: string };
    if (stored.hash !== b.previewHash) throw new ConflictException({ code: "STALE_PREVIEW", message: "The preview is out of date: run the dry run again" });
    const mode = run.mode as ImportMode;
    if (mode === "REPLACE") {
      if (!hasPermission(u.role, "catalogue.reset")) throw new ForbiddenException({ code: "FORBIDDEN", message: "Only an owner or lab director can replace the catalogue" });
      await this.reset.assertConfirm(u.orgId, b.confirmText);
    }
    const claimed = await this.prisma.catalogueImportRun.updateMany({ where: { id: run.id, orgId: u.orgId, status: "PREVIEWED" }, data: { status: "APPLYING" } });
    if (claimed.count !== 1) throw new ConflictException({ code: "IMPORT_IN_PROGRESS" });
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await lockCatalogue(tx, u.orgId);
        const sheet = this.sheetOf(run);
        const mapping = run.mapping as Mapping;
        let batchId: string | null = null;
        let archived: { tests: number; panels: number; prices: number } | null = null;
        if (mode === "REPLACE") {
          const a = await this.reset.archiveAll(tx, u, "IMPORT_REPLACE", { acknowledgeOpenOrders: b.acknowledgeOpenOrders, importRunId: run.id }).catch((e) => { if (e instanceof ConflictException && (e.getResponse() as { code?: string }).code === "CATALOGUE_EMPTY") return null; throw e; });
          if (a) { batchId = a.batchId; archived = { tests: a.counts.tests, panels: a.counts.panels, prices: a.counts.prices }; }
        }
        const plan = await this.plan(tx, u.orgId, sheet, mapping, mode);
        if (plan.hash !== stored.hash) throw new ConflictException({ code: "STALE_PREVIEW", message: "Your catalogue changed since the dry run: run it again" });
        if (plan.summary.errors > 0 && !b.skipInvalid) throw new UnprocessableEntityException({ code: "IMPORT_INVALID", summary: plan.summary, message: "Some rows are invalid: fix them or import the valid rows only" });
        const res = await this.write(tx, u, run.id, plan);
        const result = { ...res, archived, skippedInvalid: plan.summary.errors, batchId, mode };
        await tx.catalogueImportRun.update({ where: { id: run.id }, data: { status: "APPLIED", appliedAt: new Date(), result: result as unknown as Prisma.InputJsonValue, batchId } });
        await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.import.apply", entityType: "CatalogueImportRun", entityId: run.id, meta: { mode, created: res.created, updated: res.updated, unchanged: res.unchanged, skipped: res.skipped, invalid: plan.summary.errors, batchId } }, tx);
        return result;
      }, { timeout: 120_000, maxWait: 10_000 });
      return { ...result, runId: run.id, replayed: false };
    } catch (e) {
      await this.prisma.catalogueImportRun.update({ where: { id: run.id }, data: { status: "PREVIEWED" } }).catch(() => undefined);
      if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "CATALOGUE_CHANGED", message: "A test with the same code was created meanwhile: run the dry run again" });
      throw e;
    }
  }

  /** Writes the plan in the caller's transaction: bulk creates (tests, one result field each, price rows), versioned updates. Reference intervals, critical limits and results are never written. */
  private async write(tx: Prisma.TransactionClient, u: AuthUser, runId: string, plan: Plan) {
    const creates = plan.rows.filter((r) => r.action === "CREATE");
    const updates = plan.rows.filter((r) => r.action === "UPDATE");
    let reusedResultFields = 0;
    if (creates.length) {
      const codes = creates.map((c) => c.code);
      const have = new Map((await tx.analyte.findMany({ where: { orgId: u.orgId, code: { in: codes } }, select: { id: true, code: true } })).map((a) => [a.code, a.id]));
      const fresh = creates.filter((c) => !have.has(c.code));
      reusedResultFields = creates.length - fresh.length;
      const createdAnalytes = fresh.length
        ? await tx.analyte.createManyAndReturn({ data: fresh.map((c) => ({ orgId: u.orgId, code: c.code, nameEn: c.values.nameEn!, nameAr: c.values.nameAr, unit: c.values.unit, precision: 1, analyzerCodes: [c.code], valueType: "NUMERIC" as const, loincCode: c.values.loincCode })), select: { id: true, code: true } })
        : [];
      for (const a of createdAnalytes) have.set(a.code, a.id);
      const tests = await tx.testDefinition.createManyAndReturn({
        data: creates.map((c) => ({
          orgId: u.orgId, code: c.code, nameEn: c.values.nameEn!, nameAr: c.values.nameAr, specimenType: c.values.specimenType!, container: c.values.container, volumeMl: c.values.volumeMl, fastingRequired: c.values.fastingRequired ?? false,
          tatMinutes: c.values.tatMinutes, price: c.values.price!, section: c.values.section ?? "GENERAL", loincCode: c.values.loincCode, importRunId: runId,
        })),
        select: { id: true, code: true },
      });
      const idOf = new Map(tests.map((t) => [t.code, t.id]));
      await tx.testAnalyte.createMany({ data: creates.map((c) => ({ testId: idOf.get(c.code)!, analyteId: have.get(c.code)!, position: 0 })) });
      const list = await this.catalogue.defaultPriceList(tx, u.orgId);
      await tx.priceListItem.createMany({ data: creates.map((c) => ({ orgId: u.orgId, priceListId: list.id, testId: idOf.get(c.code)!, amount: c.values.price!, version: 1, createdBy: u.staffId })) });
    }
    for (const r of updates) {
      const v = r.values;
      const data: Prisma.TestDefinitionUpdateInput = {};
      for (const c of r.changes ?? []) {
        if (c.field === "price" || c.field === "unit") continue;
        (data as Record<string, unknown>)[c.field] = c.to;
      }
      if (Object.keys(data).length) await tx.testDefinition.update({ where: { id: r.existingId! }, data });
      const price = (r.changes ?? []).find((c) => c.field === "price");
      if (price) {
        const list = await this.catalogue.defaultPriceList(tx, u.orgId);
        await this.prices.set({ orgId: u.orgId, priceListId: list.id, testId: r.existingId!, amount: v.price!, actorId: u.staffId }, tx);
      }
      if ((r.changes ?? []).some((c) => c.field === "unit")) {
        const ta = await tx.testAnalyte.findFirst({ where: { testId: r.existingId! }, select: { analyteId: true } });
        if (ta) await tx.analyte.updateMany({ where: { id: ta.analyteId, orgId: u.orgId }, data: { unit: v.unit } });
      }
    }
    const s = plan.summary;
    return { created: creates.length, updated: updates.length, unchanged: s.unchanged, skipped: s.skip, reusedResultFields };
  }
}

export type { Field };
export { FIELDS };
