import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { AccountingPeriodService } from "./period.service";

/** D-FIN-PERIOD-CLOSE-1 U7 (Lab): accounting period read API. */
@ApiTags("accounting-periods") @ApiBearerAuth()
@Controller("accounting/periods")
export class AccountingPeriodController {
  constructor(@Inject(AccountingPeriodService) private readonly svc: AccountingPeriodService) {}
  @Get() @Perm("finance.reconcile") @ApiOperation({ summary: "Accounting periods for the org (optionally one ledger)" })
  async list(@CurrentUser() u: AuthUser, @Query("ledgerId") ledgerId?: string) { return this.svc.listPeriods(u.orgId, ledgerId); }
  @Get("snapshot") @Perm("finance.reconcile") @ApiOperation({ summary: "Period snapshot as engine PeriodRefs (+ label/version/reopenCount)" })
  async snapshot(@CurrentUser() u: AuthUser, @Query("ledgerId") ledgerId: string) { return this.svc.snapshot(u.orgId, ledgerId); }
}
