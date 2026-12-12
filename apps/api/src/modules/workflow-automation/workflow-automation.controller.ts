import { Body, Controller, Get, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { WORKFLOW_FLAG, WorkflowAutomationService } from "./workflow-automation.service";

const Start = z.object({ eventId: z.string().regex(/^[A-Za-z0-9:_-]{3,80}$/), labId: z.string(), itemId: z.string(), qty: z.coerce.number().positive().max(100000), dryRun: z.boolean().optional() }).strict();

/** Workflow automation for the lab: reads are always available; every write needs the flag lab.reagent_reorder_drafts (OFF => 403 FEATURE_DISABLED). No patient data. */
@ApiTags("workflow-automation")
@ApiBearerAuth()
@Controller("automation")
export class WorkflowAutomationController {
  constructor(@Inject(WorkflowAutomationService) private readonly svc: WorkflowAutomationService) {}
  @Get("status") @Perm("analytics.read") status(@CurrentUser() u: AuthUser) { return this.svc.status(u); }
  @Get("executions") @Perm("analytics.read") executions(@CurrentUser() u: AuthUser) { return this.svc.executions(u); }
  @Get("center") @Perm("analytics.read") center(@CurrentUser() u: AuthUser) { return this.svc.center(u); }
  @Post("executions") @HttpCode(200) @RequiresFlag(WORKFLOW_FLAG) @Perm("inventory.manage") @ZBody(Start)
  start(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Start>) { return this.svc.start(u, b); }
  @Post("executions/:id/approve") @HttpCode(200) @RequiresFlag(WORKFLOW_FLAG) @Perm("procurement.approve")
  approve(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.approve(u, id); }
  @Post("executions/:id/cancel") @HttpCode(200) @RequiresFlag(WORKFLOW_FLAG) @Perm("inventory.manage")
  cancel(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.cancel(u, id); }
}
