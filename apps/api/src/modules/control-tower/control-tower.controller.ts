import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { ControlTowerService } from "./control-tower.service";

@ApiTags("control-tower")
@ApiBearerAuth()
@Controller("control-tower")
export class ControlTowerController {
  constructor(@Inject(ControlTowerService) private readonly svc: ControlTowerService) {}
  @Get() @Perm("analytics.read")
  snapshot(@CurrentUser() u: AuthUser, @Query("labId") labId?: string, @Query("windowHours") windowHours?: string) {
    return this.svc.snapshot(u.orgId, { market: u.marketCode, ...(labId ? { labId } : {}), ...(windowHours ? { windowHours: Number(windowHours) || 4 } : {}) });
  }

  /** Draft reorder suggestions. OFF (403 FEATURE_DISABLED) until the per-organisation gate opens. */
  @Get("reorder-drafts") @Perm("analytics.read") @RequiresFlag("lab.reagent_reorder_drafts")
  reorderDrafts(@CurrentUser() u: AuthUser, @Query("labId") labId?: string) { return this.svc.reorderDrafts(u.orgId, u.marketCode, labId); }
}
