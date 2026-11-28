import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../../auth/decorators";
import type { AuthUser } from "../../../auth/auth.types";
import { RequiresFlag } from "../../../feature-flags/requires-flag.guard";
import { ZBody, z } from "../../../common/zod";
import { ReferenceService, type ReferenceFilters } from "./reference.service";
import { ReferenceSyncService } from "./reference-sync";

const Section = z.enum(["GENERAL", "HEMATOLOGY", "CHEMISTRY", "IMMUNOLOGY", "SEROLOGY", "COAGULATION", "URINALYSIS", "MICROBIOLOGY", "HISTOPATHOLOGY", "CYTOLOGY", "MOLECULAR"]);
const AdoptBody = z.object({
  code: z.string().min(1).max(32).optional(), nameEn: z.string().min(1).max(300).optional(), nameAr: z.string().max(300).optional(), specimenType: z.string().min(1).max(100), container: z.string().max(100).optional(),
  section: Section.optional(), price: z.coerce.number().nonnegative().max(1_000_000), tatMinutes: z.number().int().positive().max(100_000).optional(), fastingRequired: z.boolean().optional(),
  analyteCodes: z.array(z.string().min(1).max(32)).max(20).optional(), unit: z.string().max(20).optional(), valueType: z.enum(["NUMERIC", "TEXT"]).optional(),
}).strict();
const LinkBody = z.object({ testId: z.string().min(1).max(64), itemKey: z.string().min(1).max(40) }).strict();

/**
 * The LOINC based reference tests (ADR-063) inside the Test catalogue: READ-ONLY for every lab. No route creates, edits or deletes a list entry; the only writer is the signed sync (and the database
 * refuses any other). A lab ADOPTS a copy into its own catalogue (its own price, section, turnaround and result fields) or LINKS an own test to a LOINC code after a person confirms.
 */
@ApiTags("catalogue-reference")
@ApiBearerAuth()
@Controller("catalogue/reference")
export class ReferenceController {
  constructor(@Inject(ReferenceService) private readonly svc: ReferenceService, @Inject(ReferenceSyncService) private readonly sync: ReferenceSyncService) {}

  @Get("status") @Perm("catalogue.read") status() { return this.svc.status(); }
  @Get("facets") @Perm("catalogue.read") facets() { return this.svc.facets(); }
  @Get("tests") @Perm("catalogue.read") list(@CurrentUser() u: AuthUser, @Query() q: ReferenceFilters) { return this.svc.list(u.orgId, q); }
  @Get("tests/:itemKey") @Perm("catalogue.read") get(@CurrentUser() u: AuthUser, @Param("itemKey") itemKey: string) { return this.svc.get(u.orgId, itemKey); }
  @Post("tests/:itemKey/adopt") @Perm("catalogue.write") @RequiresFlag("lab.module") @HttpCode(201) @ZBody(AdoptBody) adopt(@CurrentUser() u: AuthUser, @Param("itemKey") itemKey: string, @Body() b: z.infer<typeof AdoptBody>) { return this.svc.adopt(u, itemKey, b); }

  @Post("sync") @Perm("catalogue.write") @HttpCode(200)
  async syncNow() { const r = await this.sync.syncOnce("manual"); return { ...r, state: await this.svc.status() }; }

  @Get("suggest") @Perm("catalogue.read") suggest(@CurrentUser() u: AuthUser, @Query("testId") testId: string) { return this.svc.suggest(u.orgId, testId); }
  @Post("link") @Perm("catalogue.write") @RequiresFlag("lab.module") @HttpCode(200) @ZBody(LinkBody) link(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof LinkBody>) { return this.svc.link(u, b.testId, b.itemKey); }

  @Get("changes") @Perm("catalogue.read") changes(@CurrentUser() u: AuthUser) { return this.svc.changes(u.orgId); }
  @Post("changes/:testId/acknowledge") @Perm("catalogue.write") @HttpCode(200) acknowledge(@CurrentUser() u: AuthUser, @Param("testId") testId: string) { return this.svc.acknowledge(u, testId); }
}
