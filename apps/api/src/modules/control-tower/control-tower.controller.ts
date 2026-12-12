import { Controller, Get, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ControlTowerService } from "./control-tower.service";

@ApiTags("control-tower")
@ApiBearerAuth()
@Controller("control-tower")
export class ControlTowerController {
  constructor(@Inject(ControlTowerService) private readonly svc: ControlTowerService) {}
  @Get() @Perm("analytics.read")
  snapshot(@CurrentUser() u: AuthUser, @Query("labId") labId?: string, @Query("windowHours") windowHours?: string) {
    return this.svc.snapshot(u.orgId, { ...(labId ? { labId } : {}), ...(windowHours ? { windowHours: Number(windowHours) || 4 } : {}) });
  }
}
