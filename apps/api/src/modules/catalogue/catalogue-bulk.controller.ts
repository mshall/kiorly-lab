import { Body, Controller, Get, Header, Headers, Inject, Param, Post, Query, StreamableFile } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { ZBody, z } from "../../common/zod";
import { CatalogueBulkService } from "./bulk/catalogue-bulk.service";
import { FIELDS, IMPORT_MODES, type Mapping } from "./bulk/import-core";
import { CatalogueResetService } from "./catalogue-reset.service";

const ResetBody = z.object({ confirmText: z.string().min(1).max(200), acknowledgeOpenOrders: z.boolean().optional() }).strict();
const UploadBody = z.object({ filename: z.string().min(1).max(200), contentBase64: z.string().min(4).max(4_400_000) }).strict();
const MappingZ = z.object(Object.fromEntries(FIELDS.map((f) => [f, z.number().int().min(0).max(200).nullable().optional()]))).strict();
const PreviewBody = z.object({ mode: z.enum(IMPORT_MODES as unknown as [string, ...string[]]), mapping: MappingZ.optional() }).strict();
const ApplyBody = z.object({ previewHash: z.string().length(64), skipInvalid: z.boolean().optional(), confirmText: z.string().max(200).optional(), acknowledgeOpenOrders: z.boolean().optional() }).strict();

const csvFile = (name: string) => `attachment; filename="${name}"`;

/**
 * The lab's OWN test catalogue only: reset (soft delete with 30 day undo) and import from CSV or Excel. Strictly lab scoped (orgId comes from the authenticated staff row); the platform reference list
 * (`/catalogue/reference`) is never read or written here and other labs are unreachable.
 */
@ApiTags("catalogue-bulk")
@ApiBearerAuth()
@Controller("catalogue")
export class CatalogueBulkController {
  constructor(
    @Inject(CatalogueResetService) private readonly reset: CatalogueResetService,
    @Inject(CatalogueBulkService) private readonly bulk: CatalogueBulkService,
  ) {}

  // ───────── reset ─────────
  @Get("reset/summary") @Perm("catalogue.reset") @ApiOperation({ summary: "What a reset would remove and keep, with the open orders and the undo state" }) summary(@CurrentUser() u: AuthUser) { return this.reset.summary(u.orgId); }
  @Get("reset/batches") @Perm("catalogue.reset") batches(@CurrentUser() u: AuthUser) { return this.reset.batches(u.orgId); }
  @Get("reset/backup.csv") @Perm("catalogue.reset") @Header("Content-Type", "text/csv; charset=utf-8") @Header("Cache-Control", "no-store")
  async backup(@CurrentUser() u: AuthUser, @Query("kind") kind: string) { const k = kind === "panels" ? "panels" : "tests"; return new StreamableFile(Buffer.from(await this.reset.backupCsv(u, k)), { type: "text/csv; charset=utf-8", disposition: csvFile(`catalogue-backup-${k}.csv`) }); }
  @Post("reset") @Perm("catalogue.reset") @RequiresFlag("lab.module") @ZBody(ResetBody) @ApiOperation({ summary: "Archive the lab's tests, panels and prices (undo for 30 days). Requires the lab name or the word RESET." })
  doReset(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof ResetBody>, @Headers("idempotency-key") key?: string) { return this.reset.reset(u, b, key?.slice(0, 120)); }
  @Post("reset/:batchId/undo") @Perm("catalogue.reset") @RequiresFlag("lab.module") undo(@CurrentUser() u: AuthUser, @Param("batchId") id: string) { return this.reset.undo(u, id); }

  // ───────── import ─────────
  @Get("bulk-import/template.csv") @Perm("catalogue.write") @Header("Content-Type", "text/csv; charset=utf-8") templateCsv() { return new StreamableFile(Buffer.from(this.bulk.templateCsv()), { type: "text/csv; charset=utf-8", disposition: csvFile("test-catalogue-template.csv") }); }
  @Get("bulk-import/template.xlsx") @Perm("catalogue.write") templateXlsx() { return new StreamableFile(Buffer.from(this.bulk.templateXlsx()), { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", disposition: csvFile("test-catalogue-template.xlsx") }); }
  @Post("bulk-import/runs") @Perm("catalogue.write") @RequiresFlag("lab.module") @ZBody(UploadBody) upload(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof UploadBody>) { return this.bulk.upload(u, b); }
  @Post("bulk-import/runs/:id/preview") @Perm("catalogue.write") @RequiresFlag("lab.module") @ZBody(PreviewBody) preview(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof PreviewBody>) { return this.bulk.preview(u, id, { mode: b.mode as never, mapping: b.mapping as Mapping | undefined }); }
  @Get("bulk-import/runs/:id") @Perm("catalogue.write") status(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.bulk.status(u, id); }
  @Get("bulk-import/runs/:id/rows") @Perm("catalogue.write") rows(@CurrentUser() u: AuthUser, @Param("id") id: string, @Query() q: { filter?: string; offset?: string; limit?: string }) { return this.bulk.rows(u, id, { filter: q.filter, offset: Number(q.offset) || 0, limit: Number(q.limit) || 100 }); }
  @Get("bulk-import/runs/:id/errors.csv") @Perm("catalogue.write") async errors(@CurrentUser() u: AuthUser, @Param("id") id: string) { return new StreamableFile(Buffer.from(await this.bulk.errorReport(u, id)), { type: "text/csv; charset=utf-8", disposition: csvFile("catalogue-import-problems.csv") }); }
  @Post("bulk-import/runs/:id/apply") @Perm("catalogue.write") @RequiresFlag("lab.module") @ZBody(ApplyBody) apply(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof ApplyBody>, @Headers("idempotency-key") key?: string) { return this.bulk.apply(u, id, b, key?.slice(0, 120)); }
}
