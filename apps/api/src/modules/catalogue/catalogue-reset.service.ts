import { BadRequestException, ConflictException, GoneException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import type { Db } from "../../common/db";
import { IdempotencyService } from "../../common/idempotency";
import { PrismaService } from "../../prisma/prisma.service";
import { toCsv } from "../business/exports.service";
import { catalogueLimit } from "./bulk/limits";

/** Days a reset can be undone. After that the archived rows stay (orders and results point at them) but the batch can no longer be restored in one step. */
export const UNDO_DAYS = 30;
export const CONFIRM_WORD = "RESET";

export interface ResetCounts { tests: number; panels: number; prices: number; openOrders: number }
const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** `pg_advisory_xact_lock` per lab: a reset, an undo and an import apply never run at the same time for the same lab. */
export async function lockCatalogue(tx: Db, orgId: string): Promise<void> {
  await (tx as { $executeRaw: (s: TemplateStringsArray, ...v: unknown[]) => Promise<number> }).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"catalogue:" + orgId}))`;
}

/**
 * Reset of ONE lab's own test catalogue (tests, panels, prices). Design: soft delete. Rows are archived (archivedAt, active=false), never removed, so orders, results, invoices and their price snapshots
 * keep pointing at real rows; every path that lists, orders, prices or publishes tests skips archived rows; the lab's codes are free again (partial unique index on live rows). Undo restores the whole
 * batch for 30 days. Everything here is scoped by orgId: other labs, the platform reference list (ReferenceLabTest) and result fields with their reference intervals are never touched.
 */
@Injectable()
export class CatalogueResetService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IdempotencyService) private readonly idem: IdempotencyService,
  ) {}

  /** Open orders = not released and not cancelled, with at least one live (not cancelled) item on a test of the catalogue. They keep working after a reset: their items keep their test, only NEW orders cannot use archived tests. */
  async openOrders(db: Db, orgId: string): Promise<number> {
    return db.labOrder.count({ where: { orgId, status: { notIn: ["RELEASED", "CANCELLED"] }, items: { some: { status: { not: "CANCELLED" }, test: { archivedAt: null } } } } });
  }

  async summary(orgId: string) {
    const [tenant, tests, activeTests, panels, prices, orders, openOrders, invoices, results, analytes, intervals, refState, batch, sampleOpen] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, kiorexIntakeKeyEnc: true } }),
      this.prisma.testDefinition.count({ where: { orgId, archivedAt: null } }),
      this.prisma.testDefinition.count({ where: { orgId, archivedAt: null, active: true } }),
      this.prisma.testPackage.count({ where: { orgId, archivedAt: null } }),
      this.prisma.priceListItem.count({ where: { orgId, effectiveTo: null, OR: [{ testId: { not: null } }, { packageId: { not: null } }] } }),
      this.prisma.labOrder.count({ where: { orgId } }),
      this.openOrders(this.prisma, orgId),
      this.prisma.invoice.count({ where: { orgId } }),
      this.prisma.result.count({ where: { orgId } }),
      this.prisma.analyte.count({ where: { orgId } }),
      this.prisma.referenceInterval.count({ where: { orgId } }),
      this.prisma.referenceCatalogueState.findUnique({ where: { kind: "LAB_LOINC" }, select: { itemCount: true, sourceVersion: true } }),
      this.latestUndoable(orgId),
      this.prisma.labOrder.findMany({ where: { orgId, status: { notIn: ["RELEASED", "CANCELLED"] }, items: { some: { status: { not: "CANCELLED" }, test: { archivedAt: null } } } }, select: { orderNumber: true }, orderBy: { createdAt: "asc" }, take: 5 }),
    ]);
    return {
      /** The name the person types to confirm (or the word below). */
      confirmName: tenant.name, confirmWord: CONFIRM_WORD, undoDays: UNDO_DAYS,
      remove: { tests, activeTests, panels, prices },
      keep: { orders, invoices, results, resultFields: analytes, referenceIntervals: intervals, referenceList: refState?.itemCount ?? 0 },
      openOrders: { count: openOrders, examples: sampleOpen.map((o) => o.orderNumber).filter(Boolean) as string[] },
      kiorexConnected: Boolean(tenant.kiorexIntakeKeyEnc),
      undo: batch,
    };
  }

  private async latestUndoable(orgId: string) {
    const b = await this.prisma.catalogueArchiveBatch.findFirst({ where: { orgId, undoneAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
    return b ? this.batchView(b) : null;
  }
  private batchView(b: { id: string; kind: string; createdAt: Date; expiresAt: Date; undoneAt: Date | null; counts: unknown }) {
    return { id: b.id, kind: b.kind, createdAt: b.createdAt, expiresAt: b.expiresAt, undoneAt: b.undoneAt, undoable: !b.undoneAt && b.expiresAt > new Date(), counts: b.counts as ResetCounts };
  }
  async batches(orgId: string) {
    const rows = await this.prisma.catalogueArchiveBatch.findMany({ where: { orgId }, orderBy: { createdAt: "desc" }, take: 10 });
    return { items: rows.map((b) => this.batchView(b)) };
  }

  /** CSV of the live catalogue, importable by the catalogue import (same columns). Tests or panels. */
  async backupCsv(u: AuthUser, kind: "tests" | "panels"): Promise<string> {
    await catalogueLimit(this.prisma, u.orgId, "backup");
    let csv: string;
    if (kind === "tests") {
      const rows = await this.prisma.testDefinition.findMany({ where: { orgId: u.orgId, archivedAt: null }, include: { analytes: { include: { analyte: { select: { code: true, unit: true } } }, orderBy: { position: "asc" } } }, orderBy: { code: "asc" } });
      csv = toCsv(["code", "name_en", "name_ar", "loinc", "specimen", "unit", "price", "turnaround_minutes", "section", "container", "volume_ml", "fasting", "send_out", "active", "result_fields"],
        rows.map((t) => [t.code, t.nameEn, t.nameAr, t.loincCode, t.specimenType, t.analytes.length === 1 ? t.analytes[0]!.analyte.unit : t.analytes.map((a) => a.analyte.unit ?? "").join("|"), Number(t.price), t.tatMinutes, t.section, t.container, t.volumeMl == null ? null : Number(t.volumeMl), t.fastingRequired ? "yes" : "no", t.sendOut ? "yes" : "no", t.active ? "yes" : "no", t.analytes.map((a) => a.analyte.code).join("|")]));
    } else {
      const rows = await this.prisma.testPackage.findMany({ where: { orgId: u.orgId, archivedAt: null }, include: { items: { include: { test: { select: { code: true } } } } }, orderBy: { code: "asc" } });
      csv = toCsv(["panel_code", "name_en", "name_ar", "price", "tests"], rows.map((p) => [p.code, p.nameEn, p.nameAr, Number(p.price), p.items.map((i) => i.test.code).sort().join("|")]));
    }
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.backup.download", entityType: "Tenant", entityId: u.orgId, meta: { kind } });
    return `﻿${csv}`;
  }

  private confirmOk(typed: string | undefined, tenantName: string): boolean {
    const t = norm(typed ?? "");
    return t !== "" && (t === norm(tenantName) || t === norm(CONFIRM_WORD));
  }
  async assertConfirm(orgId: string, typed: string | undefined): Promise<void> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } });
    if (!this.confirmOk(typed, tenant.name)) throw new BadRequestException({ code: "CONFIRMATION_MISMATCH", message: "Type the lab name or the confirmation word exactly" });
  }

  /** Archives the whole catalogue of the lab inside the caller's transaction. Used by the reset and by the replace import. */
  async archiveAll(tx: Db, u: AuthUser, kind: "RESET" | "IMPORT_REPLACE", opts: { acknowledgeOpenOrders?: boolean; importRunId?: string } = {}) {
    await lockCatalogue(tx, u.orgId);
    const open = await this.openOrders(tx, u.orgId);
    if (open > 0 && !opts.acknowledgeOpenOrders) throw new ConflictException({ code: "OPEN_ORDERS_REFERENCE_TESTS", openOrders: open, message: "Open orders use tests of this catalogue: confirm that they should continue with the archived tests" });
    const tests = await tx.testDefinition.findMany({ where: { orgId: u.orgId, archivedAt: null }, select: { id: true, active: true } });
    const panels = await tx.testPackage.findMany({ where: { orgId: u.orgId, archivedAt: null }, select: { id: true } });
    if (!tests.length && !panels.length) throw new ConflictException({ code: "CATALOGUE_EMPTY", message: "There is nothing to reset" });
    const now = new Date();
    const counts: ResetCounts = { tests: tests.length, panels: panels.length, prices: 0, openOrders: open };
    const batch = await tx.catalogueArchiveBatch.create({
      data: { orgId: u.orgId, kind, actorId: u.staffId, expiresAt: new Date(now.getTime() + UNDO_DAYS * 86_400_000), counts: { ...counts }, detail: { wasInactive: tests.filter((t) => !t.active).map((t) => t.id) }, importRunId: opts.importRunId ?? null },
    });
    const testIds = tests.map((t) => t.id), panelIds = panels.map((p) => p.id);
    if (testIds.length) await tx.testDefinition.updateMany({ where: { orgId: u.orgId, id: { in: testIds } }, data: { archivedAt: now, active: false, archiveBatchId: batch.id } });
    if (panelIds.length) await tx.testPackage.updateMany({ where: { orgId: u.orgId, id: { in: panelIds } }, data: { archivedAt: now, archiveBatchId: batch.id } });
    const closed = await tx.priceListItem.updateMany({ where: { orgId: u.orgId, effectiveTo: null, OR: [{ testId: { in: testIds } }, { packageId: { in: panelIds } }] }, data: { effectiveTo: now, closedByBatchId: batch.id } });
    counts.prices = closed.count;
    await tx.catalogueArchiveBatch.update({ where: { id: batch.id }, data: { counts: { ...counts } } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: kind === "RESET" ? "catalogue.reset" : "catalogue.import.replace_archive", entityType: "CatalogueArchiveBatch", entityId: batch.id, meta: { ...counts, expiresAt: batch.expiresAt.toISOString() } }, tx);
    return { batchId: batch.id, counts, expiresAt: batch.expiresAt };
  }

  /** The reset itself. `idempotencyKey` replays the stored answer instead of archiving twice. */
  async reset(u: AuthUser, b: { confirmText?: string; acknowledgeOpenOrders?: boolean }, idempotencyKey?: string) {
    await catalogueLimit(this.prisma, u.orgId, "reset");
    await this.assertConfirm(u.orgId, b.confirmText);
    const run = async () => {
      const out = await this.prisma.$transaction((tx) => this.archiveAll(tx, u, "RESET", { acknowledgeOpenOrders: b.acknowledgeOpenOrders }), { timeout: 60_000 });
      return { ...out, undoableUntil: out.expiresAt };
    };
    return idempotencyKey ? this.idem.run(u.orgId, "catalogue.reset", idempotencyKey, run) : run();
  }

  /** Undo of a batch inside its window. Rows whose code is taken again by a live test, or whose reference entry was adopted again, stay archived and are counted. */
  async undo(u: AuthUser, batchId: string) {
    await catalogueLimit(this.prisma, u.orgId, "undo");
    return this.prisma.$transaction(async (tx) => {
      await lockCatalogue(tx, u.orgId);
      const b = await tx.catalogueArchiveBatch.findFirst({ where: { id: batchId, orgId: u.orgId } });
      if (!b) throw new NotFoundException({ code: "BATCH_NOT_FOUND" });
      if (b.undoneAt) throw new ConflictException({ code: "ALREADY_UNDONE" });
      if (b.expiresAt <= new Date()) throw new GoneException({ code: "UNDO_EXPIRED", message: "The undo window of this reset is over" });
      const now = new Date();
      const undoTag = `${b.id}:undo`;
      if (b.kind === "IMPORT_REPLACE" && b.importRunId) {
        // the rows that import created would collide with the restored codes: archive them (they stay for any order that used them)
        const created = await tx.testDefinition.findMany({ where: { orgId: u.orgId, importRunId: b.importRunId, archivedAt: null }, select: { id: true } });
        const ids = created.map((c) => c.id);
        if (ids.length) {
          await tx.testDefinition.updateMany({ where: { orgId: u.orgId, id: { in: ids } }, data: { archivedAt: now, active: false, archiveBatchId: undoTag } });
          await tx.priceListItem.updateMany({ where: { orgId: u.orgId, effectiveTo: null, testId: { in: ids } }, data: { effectiveTo: now, closedByBatchId: undoTag } });
        }
      }
      const wasInactive = new Set(((b.detail as { wasInactive?: string[] } | null)?.wasInactive) ?? []);
      const tests = await tx.testDefinition.findMany({ where: { orgId: u.orgId, archiveBatchId: b.id, archivedAt: { not: null } }, select: { id: true, code: true, referenceItemId: true } });
      const panels = await tx.testPackage.findMany({ where: { orgId: u.orgId, archiveBatchId: b.id, archivedAt: { not: null } }, select: { id: true, code: true } });
      const liveCodes = new Set((await tx.testDefinition.findMany({ where: { orgId: u.orgId, archivedAt: null }, select: { code: true } })).map((x) => x.code));
      const liveRefs = new Set((await tx.testDefinition.findMany({ where: { orgId: u.orgId, archivedAt: null, referenceItemId: { not: null } }, select: { referenceItemId: true } })).map((x) => x.referenceItemId!));
      const livePanels = new Set((await tx.testPackage.findMany({ where: { orgId: u.orgId, archivedAt: null }, select: { code: true } })).map((x) => x.code));
      const okTests = tests.filter((t) => !liveCodes.has(t.code) && !(t.referenceItemId && liveRefs.has(t.referenceItemId)));
      const okPanels = panels.filter((p) => !livePanels.has(p.code));
      const skipped = { tests: tests.length - okTests.length, panels: panels.length - okPanels.length, codes: [...tests.filter((t) => !okTests.includes(t)).map((t) => t.code), ...panels.filter((p) => !okPanels.includes(p)).map((p) => p.code)].slice(0, 20) };
      const activeIds = okTests.filter((t) => !wasInactive.has(t.id)).map((t) => t.id), inactiveIds = okTests.filter((t) => wasInactive.has(t.id)).map((t) => t.id);
      if (activeIds.length) await tx.testDefinition.updateMany({ where: { orgId: u.orgId, id: { in: activeIds } }, data: { archivedAt: null, archiveBatchId: null, active: true } });
      if (inactiveIds.length) await tx.testDefinition.updateMany({ where: { orgId: u.orgId, id: { in: inactiveIds } }, data: { archivedAt: null, archiveBatchId: null } });
      if (okPanels.length) await tx.testPackage.updateMany({ where: { orgId: u.orgId, id: { in: okPanels.map((p) => p.id) } }, data: { archivedAt: null, archiveBatchId: null } });
      const reopened = await tx.priceListItem.updateMany({ where: { orgId: u.orgId, closedByBatchId: b.id, OR: [{ testId: { in: okTests.map((t) => t.id) } }, { packageId: { in: okPanels.map((p) => p.id) } }] }, data: { effectiveTo: null, closedByBatchId: null } });
      await tx.catalogueArchiveBatch.update({ where: { id: b.id }, data: { undoneAt: now, undoneBy: u.staffId } });
      const out = { batchId: b.id, restored: { tests: okTests.length, panels: okPanels.length, prices: reopened.count }, skipped };
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "catalogue.reset.undo", entityType: "CatalogueArchiveBatch", entityId: b.id, meta: { restored: out.restored, skipped: { tests: skipped.tests, panels: skipped.panels } } }, tx);
      return out;
    }, { timeout: 60_000 });
  }
}

