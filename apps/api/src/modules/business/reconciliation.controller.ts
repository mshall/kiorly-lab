import { Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { ReconciliationService } from "./reconciliation.service";

const Import = z.object({ csv: z.string().min(10).max(2_000_000), filename: z.string().max(200).optional() }).strict();
const Manual = z.object({ paymentId: z.string().min(1) }).strict();
const Ignore = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

/** Bank reconciliation (E32): statement import, matching, exceptions, maker-checker close. Works on records only; moves no money. */
@ApiTags("reconciliation")
@ApiBearerAuth()
@Controller("reconciliation")
export class ReconciliationController {
  constructor(@Inject(ReconciliationService) private readonly svc: ReconciliationService) {}
  @Get("statements") @Perm("finance.reconcile") list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post("statements") @Perm("finance.reconcile") @RequiresFlag("lab.module") @ZBody(Import) import(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Import>) { return this.svc.importCsv(u, b.csv, b.filename); }
  @Get("statements/:id") @Perm("finance.reconcile") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.get(u, id); }
  @Post("statements/:id/auto-match") @Perm("finance.reconcile") @RequiresFlag("lab.module") auto(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.autoMatch(u, id); }
  @Post("lines/:id/match") @Perm("finance.reconcile") @RequiresFlag("lab.module") @ZBody(Manual) match(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Manual>) { return this.svc.manualMatch(u, id, b.paymentId); }
  @Post("lines/:id/unmatch") @Perm("finance.reconcile") @RequiresFlag("lab.module") unmatch(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.unmatch(u, id); }
  @Post("lines/:id/ignore") @Perm("finance.reconcile") @RequiresFlag("lab.module") @ZBody(Ignore) ignore(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Ignore>) { return this.svc.ignore(u, id, b.reason); }
  @Post("statements/:id/prepare-close") @Perm("finance.reconcile") @RequiresFlag("lab.module") prepare(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.prepareClose(u, id); }
  @Post("statements/:id/approve-close") @Perm("finance.reconcile.approve") @RequiresFlag("lab.module") approve(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.approveClose(u, id); }
}
