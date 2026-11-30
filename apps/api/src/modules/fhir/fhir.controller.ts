import { Body, Controller, Get, Inject, Param, Put, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { capabilityStatement, operationOutcome } from "./fhir.mapping";
import { FhirError, FhirService, isFhirType } from "./fhir.service";

const Toggle = z.object({ enabled: z.boolean() }).strict();
const MIME = "application/fhir+json; charset=utf-8";

/**
 * Read-only FHIR R4 export (L-P1-13). Staff-authenticated like every other endpoint (bearer token), permission `fhir.read`, organisation switch default OFF.
 * Errors from the FHIR routes are OperationOutcome resources; authentication and permission failures keep the platform's standard JSON error. No write interaction exists.
 */
@ApiTags("fhir")
@ApiBearerAuth()
@Controller()
export class FhirController {
  constructor(@Inject(FhirService) private readonly svc: FhirService) {}

  @Get("fhir-export/settings") @Perm("dashboard.read") status(@CurrentUser() u: AuthUser) { return this.svc.status(u.orgId); }
  @Put("fhir-export/settings") @Perm("settings.manage") @ZBody(Toggle) set(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Toggle>) { return this.svc.setEnabled(u, b.enabled); }

  private async send(res: Response, run: () => Promise<unknown>) {
    try { const body = await run(); res.status(200).type(MIME).send(JSON.stringify(body)); } catch (e) {
      if (!(e instanceof FhirError)) throw e;
      res.status(e.status).type(MIME).send(JSON.stringify(operationOutcome("error", e.issueCode, e.message)));
    }
  }

  @Get("fhir/metadata") @Perm("fhir.read")
  metadata(@CurrentUser() u: AuthUser, @Req() req: Request, @Res() res: Response) { return this.send(res, async () => { await this.svc.assertEnabled(u.orgId); return capabilityStatement(`${req.protocol}://${req.get("host")}/api/v1/fhir`); }); }

  @Get("fhir/:type") @Perm("fhir.read")
  search(@CurrentUser() u: AuthUser, @Param("type") type: string, @Query() q: { patient?: string; _count?: string; _page?: string }, @Res() res: Response) {
    return this.send(res, async () => { if (!isFhirType(type)) throw new FhirError(404, "not-supported", `resource type ${type} is not exported`); return this.svc.search(u, type, q, `/api/v1/fhir/${type}`); });
  }

  @Get("fhir/:type/:id") @Perm("fhir.read")
  read(@CurrentUser() u: AuthUser, @Param("type") type: string, @Param("id") id: string, @Res() res: Response) {
    return this.send(res, async () => { if (!isFhirType(type)) throw new FhirError(404, "not-supported", `resource type ${type} is not exported`); return this.svc.read(u, type, id); });
  }
}
