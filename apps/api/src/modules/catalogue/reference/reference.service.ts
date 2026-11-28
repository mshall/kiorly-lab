import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { LOINC_REQUIRED_NOTICE, isValidLoincNum, normaliseSearchText } from "@kiorex/contracts";
import { Prisma, type LabSection } from "../../../generated/prisma/client";
import type { AuthUser } from "../../../auth/auth.types";
import { AuditService } from "../../../audit/audit.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { CatalogueService } from "../catalogue.service";
import { KIND, ReferenceSyncService } from "./reference-sync";

type Row = Record<string, any>;
const MAX_PAGE = 100;

export interface ReferenceFilters { q?: string; class?: string; system?: string; status?: string; adopted?: string; hasArabic?: string; deprecated?: string; cursor?: string; limit?: string }
export interface AdoptInput {
  /** The lab's own code for the test (default: the LOINC code). */
  code?: string; nameEn?: string; nameAr?: string; specimenType: string; container?: string; section?: LabSection; price: number; tatMinutes?: number; fastingRequired?: boolean;
  /** Result field. Either link existing analytes, or let the adoption create one with the confirmed unit. Reference intervals are never copied: they stay the lab's own. */
  analyteCodes?: string[]; unit?: string; valueType?: "NUMERIC" | "TEXT";
}

/** Suggested section for a LOINC class: only a suggestion, the lab confirms it in the adopt dialog. */
export function suggestSection(loincClass: string | null | undefined): LabSection {
  const c = (loincClass ?? "").toUpperCase();
  if (c.startsWith("HEM") || c === "BC") return "HEMATOLOGY";
  if (c.startsWith("COAG")) return "COAGULATION";
  if (c.startsWith("MICRO") || c === "ABXBACT") return "MICROBIOLOGY";
  if (c.startsWith("SERO")) return "SEROLOGY";
  if (c.startsWith("UA")) return "URINALYSIS";
  if (c.startsWith("CHEM") || c.startsWith("DRUG") || c.startsWith("TOX")) return "CHEMISTRY";
  if (c.startsWith("CYTO")) return "CYTOLOGY";
  if (c.startsWith("PATH")) return "HISTOPATHOLOGY";
  if (c.startsWith("MOLPATH") || c.startsWith("MOLEC")) return "MOLECULAR";
  if (c.startsWith("IMMUN") || c.startsWith("ALLERGY")) return "IMMUNOLOGY";
  return "GENERAL";
}

const toView = (r: Row) => ({
  itemKey: r.itemKey, version: r.version, status: r.status, loincNum: r.loincNum, nameEn: r.nameEn, nameAr: r.nameAr ?? null, shortName: r.shortName ?? null, component: r.component ?? null, property: r.property ?? null, timeAspect: r.timeAspect ?? null,
  system: r.system ?? null, scale: r.scale ?? null, method: r.method ?? null, loincClass: r.loincClass ?? null, exampleUcumUnits: r.exampleUcumUnits ?? null, loincStatus: r.loincStatus ?? null, externalCopyrightNotice: r.externalCopyrightNotice ?? null,
  loincVersion: r.loincVersion ?? null, snapshotSeq: r.snapshotSeq, sourceName: r.sourceName, sourceAsOf: (r.sourceAsOf as Date).toISOString().slice(0, 10), licenceCode: r.licenceCode, suggestedSection: suggestSection(r.loincClass), adoptedTestId: r.adoptedTestId ?? null,
});

@Injectable()
export class ReferenceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService, @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(ReferenceSyncService) private readonly sync: ReferenceSyncService, @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async status() {
    const s = await this.sync.state();
    const empty = !s || s.snapshotSeq === 0 || s.itemCount === 0;
    return {
      kind: KIND, configured: this.sync.configured(), empty, name: s?.name ?? "Laboratory tests (LOINC)", nameAr: s?.nameAr ?? null, licenceCode: s?.licenceCode ?? null, snapshotSeq: s?.snapshotSeq ?? 0,
      /** Wording the LOINC licence requires wherever LOINC content is shown. Always present, even before the first sync. */
      attributionText: s?.attributionText || LOINC_REQUIRED_NOTICE, loincNotice: LOINC_REQUIRED_NOTICE, loincVersion: s?.sourceVersion ?? null, asOf: s?.asOf ? s.asOf.toISOString().slice(0, 10) : null, sourceName: s?.sourceName ?? null,
      itemCount: s?.itemCount ?? 0, lastSyncAt: s?.lastSyncAt ?? null, lastAttemptAt: s?.lastAttemptAt ?? null, lastStatus: s?.lastStatus ?? "NEVER", lastError: s?.lastError ?? null,
    };
  }

  private where(f: ReferenceFilters) {
    const w: Prisma.Sql[] = [];
    if (f.class) w.push(Prisma.sql`r."loincClass" = ${f.class}`);
    if (f.system) w.push(Prisma.sql`r.system = ${f.system}`);
    w.push(f.status === "WITHDRAWN" ? Prisma.sql`r.status = 'WITHDRAWN'` : f.status === "ALL" ? Prisma.sql`true` : Prisma.sql`r.status = 'ACTIVE'`);
    if (f.deprecated !== "true" && f.status !== "WITHDRAWN") w.push(Prisma.sql`COALESCE(r."loincStatus", '') <> 'DEPRECATED'`); // deprecated codes are kept but hidden from adoption by default
    if (f.hasArabic === "true") w.push(Prisma.sql`r."nameAr" IS NOT NULL`);
    if (f.adopted === "true") w.push(Prisma.sql`t.id IS NOT NULL`); else if (f.adopted === "false") w.push(Prisma.sql`t.id IS NULL`);
    for (const tok of normaliseSearchText(f.q).split(" ").filter(Boolean).slice(0, 8)) w.push(Prisma.sql`r."searchText" LIKE ${`%${tok.replace(/[\\%_]/g, "\\$&")}%`}`);
    return w;
  }

  async list(orgId: string, f: ReferenceFilters) {
    const w = this.where(f); const limit = Math.min(MAX_PAGE, Math.max(1, Number(f.limit) || 50));
    if (f.cursor) {
      let cur: [string, string];
      try { cur = JSON.parse(Buffer.from(f.cursor, "base64url").toString("utf8")); if (!Array.isArray(cur) || cur.length !== 2) throw new Error(); } catch { throw new BadRequestException({ code: "BAD_CURSOR" }); }
      w.push(Prisma.sql`(r."sortKey", r."itemKey") > (${String(cur[0])}, ${String(cur[1])})`);
    }
    const rows = await this.prisma.$queryRaw<Row[]>`SELECT r.*, t.id AS "adoptedTestId" FROM "ReferenceLabTest" r LEFT JOIN "TestDefinition" t ON t."orgId" = ${orgId} AND t."referenceItemId" = r."itemKey"
      WHERE ${w.length ? Prisma.join(w, " AND ") : Prisma.sql`true`} ORDER BY r."sortKey", r."itemKey" LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit); const last = page[page.length - 1];
    return { items: page.map(toView), nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify([last.sortKey, last.itemKey])).toString("base64url") : null };
  }

  async facets() {
    const one = async (col: string) => (await this.prisma.$queryRawUnsafe<Array<{ v: string }>>(`SELECT DISTINCT "${col}" AS v FROM "ReferenceLabTest" WHERE "${col}" IS NOT NULL ORDER BY 1 LIMIT 300`)).map((x) => x.v);
    return { class: await one("loincClass"), system: await one("system") };
  }

  async get(orgId: string, itemKey: string) {
    const r = await this.prisma.$queryRaw<Row[]>`SELECT r.*, t.id AS "adoptedTestId" FROM "ReferenceLabTest" r LEFT JOIN "TestDefinition" t ON t."orgId" = ${orgId} AND t."referenceItemId" = r."itemKey" WHERE r."itemKey" = ${itemKey}`;
    if (!r[0]) throw new NotFoundException({ code: "REFERENCE_NOT_FOUND" });
    return { ...toView(r[0]), payload: r[0].payload };
  }

  /**
   * Adopt = copy the standard's identity (LOINC code, name, specimen) into the lab's own TestDefinition. Price, section, turnaround, code and the result field stay the lab's: nothing here fills a reference
   * interval, a price or a result. A deprecated or withdrawn code is refused, and the same entry cannot be adopted twice (database unique index).
   */
  async adopt(u: AuthUser, itemKey: string, dto: AdoptInput) {
    const r = await this.prisma.referenceLabTest.findUnique({ where: { itemKey } });
    if (!r) throw new NotFoundException({ code: "REFERENCE_NOT_FOUND" });
    if (r.status !== "ACTIVE") throw new ConflictException({ code: "REFERENCE_WITHDRAWN", message: "This code was withdrawn by the source" });
    if (r.loincStatus === "DEPRECATED") throw new ConflictException({ code: "REFERENCE_DEPRECATED", message: "This LOINC code is deprecated: choose its replacement" });
    const existing = await this.prisma.testDefinition.findFirst({ where: { orgId: u.orgId, referenceItemId: itemKey, archivedAt: null }, select: { id: true } });
    if (existing) throw new ConflictException({ code: "ALREADY_ADOPTED", testId: existing.id });
    const code = (dto.code ?? r.loincNum).trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code)) throw new BadRequestException({ code: "BAD_TEST_CODE", message: "Use letters, digits, dot, dash or underscore (at most 32)" });
    if (await this.prisma.testDefinition.findFirst({ where: { orgId: u.orgId, code, archivedAt: null } })) throw new ConflictException({ code: "TEST_CODE_EXISTS" });
    const links = (dto.analyteCodes ?? []).filter(Boolean);
    const unit = dto.unit?.trim() || undefined;
    const newAnalytes = links.length ? [] : [{ code, nameEn: dto.nameEn?.trim() || r.nameEn, nameAr: dto.nameAr?.trim() || r.nameAr || undefined, unit, valueType: dto.valueType ?? (r.scale === "Qn" ? ("NUMERIC" as const) : ("TEXT" as const)), loincCode: r.loincNum, referenceItemId: itemKey }];
    if (newAnalytes.length && await this.prisma.analyte.findFirst({ where: { orgId: u.orgId, code } })) throw new ConflictException({ code: "ANALYTE_CODE_EXISTS", message: "A result field with this code exists: link it instead" });
    const t = await this.catalogue.createTest(u, {
      code, nameEn: dto.nameEn?.trim() || r.nameEn, nameAr: dto.nameAr?.trim() || r.nameAr || undefined, specimenType: dto.specimenType, container: dto.container, price: dto.price, tatMinutes: dto.tatMinutes, fastingRequired: dto.fastingRequired,
      section: dto.section ?? suggestSection(r.loincClass), analyteCodes: links, newAnalytes, reference: { loincCode: r.loincNum, referenceItemId: itemKey, referenceVersionAtAdoption: r.version },
    }).catch((e) => { if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "ALREADY_ADOPTED" }); throw e; });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.reference_adopt", entityType: "TestDefinition", entityId: t.id, meta: { itemKey, version: r.version } });
    return this.catalogue.getTest(u.orgId, t.id);
  }

  // ───────────── own tests: suggest and link a LOINC code (a person confirms) ─────────────

  async suggest(orgId: string, testId: string) {
    const t = await this.prisma.testDefinition.findFirst({ where: { id: testId, orgId } });
    if (!t) throw new NotFoundException({ code: "TEST_NOT_FOUND" });
    const norm = normaliseSearchText([t.nameEn, t.nameAr].filter(Boolean).join(" "));
    if (!norm) return { items: [] };
    const rows = await this.prisma.$queryRaw<Row[]>`SELECT r.*, similarity(r."searchText", ${norm}) AS score FROM "ReferenceLabTest" r
      WHERE r.status = 'ACTIVE' AND COALESCE(r."loincStatus", '') <> 'DEPRECATED' AND NOT EXISTS (SELECT 1 FROM "TestDefinition" a WHERE a."orgId" = ${orgId} AND a."referenceItemId" = r."itemKey")
      ORDER BY (CASE WHEN r.system IS NOT NULL AND lower(r.system) = lower(${t.specimenType}) THEN 0 ELSE 1 END), similarity(r."searchText", ${norm}) DESC LIMIT 8`;
    return { items: rows.map((r) => ({ ...toView(r), score: Number(r.score) })) };
  }

  /** A person links an existing own test to a list entry. Only the standard's identity is stored; the lab's name, price, specimen and results are untouched. */
  async link(u: AuthUser, testId: string, itemKey: string) {
    const t = await this.prisma.testDefinition.findFirst({ where: { id: testId, orgId: u.orgId } });
    if (!t) throw new NotFoundException({ code: "TEST_NOT_FOUND" });
    if (t.referenceItemId) throw new ConflictException({ code: "ALREADY_LINKED" });
    const r = await this.prisma.referenceLabTest.findUnique({ where: { itemKey } });
    if (!r || r.status !== "ACTIVE") throw new NotFoundException({ code: "REFERENCE_NOT_FOUND" });
    if (r.loincStatus === "DEPRECATED") throw new ConflictException({ code: "REFERENCE_DEPRECATED" });
    if (await this.prisma.testDefinition.findFirst({ where: { orgId: u.orgId, referenceItemId: itemKey, archivedAt: null }, select: { id: true } })) throw new ConflictException({ code: "ALREADY_ADOPTED" });
    await this.prisma.$transaction(async (tx) => {
      await tx.testDefinition.update({ where: { id: testId }, data: { loincCode: r.loincNum, referenceItemId: itemKey, referenceVersionAtAdoption: r.version } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.reference_link", entityType: "TestDefinition", entityId: testId, meta: { itemKey, version: r.version } }, tx);
    });
    return this.catalogue.getTest(u.orgId, testId);
  }

  // ───────────── a list entry changed after adoption ─────────────

  async changes(orgId: string) {
    const rows = await this.prisma.$queryRaw<Row[]>`SELECT t.id AS "testId", t.code, t."nameEn" AS "testName", t."referenceVersionAtAdoption" AS "adoptedVersion", r."itemKey", r.version AS "currentVersion", r.status, r."loincStatus", r."nameEn" AS "refName"
      FROM "TestDefinition" t JOIN "ReferenceLabTest" r ON r."itemKey" = t."referenceItemId" WHERE t."orgId" = ${orgId} AND (r.version > COALESCE(t."referenceVersionAtAdoption", 0) OR r.status = 'WITHDRAWN' OR r."loincStatus" = 'DEPRECATED') ORDER BY t.code LIMIT 500`;
    return { items: rows.map((r) => ({ testId: r.testId, code: r.code, testName: r.testName, itemKey: r.itemKey, adoptedVersion: r.adoptedVersion, currentVersion: r.currentVersion, withdrawn: r.status === "WITHDRAWN", deprecated: r.loincStatus === "DEPRECATED", referenceName: r.refName })) };
  }

  /** The lab has looked at the change. Only the recorded version moves; the lab's own name, price, specimen, results and intervals are never rewritten by the list. */
  async acknowledge(u: AuthUser, testId: string) {
    const t = await this.prisma.testDefinition.findFirst({ where: { id: testId, orgId: u.orgId } });
    if (!t || !t.referenceItemId) throw new NotFoundException({ code: "TEST_NOT_FOUND" });
    const r = await this.prisma.referenceLabTest.findUnique({ where: { itemKey: t.referenceItemId } });
    if (!r) throw new NotFoundException({ code: "REFERENCE_NOT_FOUND" });
    await this.prisma.$transaction(async (tx) => {
      await tx.testDefinition.update({ where: { id: testId }, data: { referenceVersionAtAdoption: r.version } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.reference_acknowledge", entityType: "TestDefinition", entityId: testId, meta: { itemKey: r.itemKey, from: t.referenceVersionAtAdoption, to: r.version } }, tx);
    });
    return { testId, referenceVersionAtAdoption: r.version };
  }
}

/** Periodic signed pull of the reference list (off in tests and when JOBS_ENABLED=false). A failure keeps the previous version. */
@Injectable()
export class ReferenceScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("reference-scheduler");
  private timers: NodeJS.Timeout[] = [];
  constructor(@Inject(ReferenceSyncService) private readonly sync: ReferenceSyncService) {}
  onModuleInit() {
    if (process.env.JOBS_ENABLED === "false" || process.env.NODE_ENV === "test") return;
    const run = () => void this.sync.syncOnce("schedule").catch((e) => this.log.warn(String(e)));
    const every = setInterval(run, Number(process.env.REFERENCE_SYNC_INTERVAL_MS) || 15 * 60_000); every.unref();
    const first = setTimeout(run, 20_000); first.unref();
    this.timers.push(every, first);
  }
  onModuleDestroy() { for (const t of this.timers) clearInterval(t); }
}

export { isValidLoincNum };
