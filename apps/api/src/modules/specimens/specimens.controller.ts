import { BadRequestException, Body, Controller, Get, Header, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { SpecimenExceptionService } from "./specimen-exception.service";
import { AccessionLookupService } from "./accession-lookup.service";
import { LABEL_REPRINT_REASONS, SpecimensService } from "./specimens.service";
import { TraceabilityReconciliationService } from "./traceability-reconciliation.service";

const Transit = z.object({ scannedBarcode: z.string().optional(), temperatureC: z.number().min(-90).max(60).optional(), location: z.string().max(120).optional(), note: z.string().max(500).optional() }).strict();
const Reject = z.object({ reason: z.enum(["HAEMOLYSED", "INSUFFICIENT_VOLUME", "MISLABELLED", "WRONG_CONTAINER", "CLOTTED", "OTHER", "LIPAEMIC", "LEAKED", "UNLABELLED", "TEMPERATURE_EXCURSION", "STABILITY_EXCEEDED"]), note: z.string().max(500).optional() }).strict();
const Aliquot = z.object({ count: z.number().int().min(1).max(20), volumeMl: z.number().positive().max(100).optional() }).strict();
const REASONS = ["LABEL_UNREADABLE", "LABEL_DAMAGED", "WRONG_LABEL_PRINTED", "DUPLICATE_ACCESSION", "PRE_PRINTED_LABEL_SWAP", "OTHER"] as const;
const Relabel = z.object({ newBarcode: z.string().min(3).max(40), reason: z.enum(REASONS), note: z.string().min(10).max(300), witnessId: z.string() }).strict();
const Reassign = z.object({ toOrderId: z.string(), reason: z.enum(REASONS), note: z.string().min(10).max(300), witnessId: z.string() }).strict();
const Reprint = z.object({ reason: z.enum(LABEL_REPRINT_REASONS) }).strict();
const Scan = z.object({ barcode: z.string().min(1) }).strict();
const Accession = z.object({ accessionNumber: z.string().optional() }).strict();

/** Safety path (ADR-025): nothing here is flag-gated. */
@ApiTags("specimens")
@ApiBearerAuth()
@Controller()
export class SpecimensController {
  constructor(@Inject(SpecimensService) private readonly svc: SpecimensService, @Inject(SpecimenExceptionService) private readonly exceptions: SpecimenExceptionService, @Inject(AccessionLookupService) private readonly lookup: AccessionLookupService, @Inject(TraceabilityReconciliationService) private readonly reconciliation: TraceabilityReconciliationService) {}

  /** G01 S08: exact count reconciliation of the traceability chain for an order-creation window (default: today). */
  @Get("traceability/reconciliation") @Perm("dashboard.read") reconcile(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const to = q.to ? new Date(q.to) : new Date(Date.now() + 60_000);
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw new BadRequestException({ code: "WINDOW_INVALID" });
    return this.reconciliation.run(u, from, to);
  }
  @Get("specimens") @Perm("specimens.read") list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) { return this.svc.list(u, q); }
  @Post("specimens/scan") @Perm("specimens.read") @ZBody(Scan) scan(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Scan>) { return this.svc.byBarcode(u.orgId, b.barcode); }
  // ADR-084 exception path (authorised, witnessed, audited) and the global specimen id
  @Get("specimens/global/:globalId") @Perm("specimens.read") byGlobal(@CurrentUser() u: AuthUser, @Param("globalId") g: string) { return this.exceptions.byGlobalId(u.orgId, g); }
  @Post("specimens/:id/exception/relabel") @Perm("specimens.exception") @ZBody(Relabel) relabel(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Relabel>) { return this.exceptions.relabel(u, id, b); }
  @Post("specimens/:id/exception/reassign") @Perm("specimens.exception") @ZBody(Reassign) reassign(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reassign>) { return this.exceptions.reassign(u, id, b); }
  @Get("specimens/:id/exceptions") @Perm("specimens.read") exceptionList(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.exceptions.list(u.orgId, id); }
  /** S08 lookup by a permitted accession: location, handlers, timestamps, delay reasons, label prints, versions, signatory, delivery status, turnaround clocks. */
  @Get("specimens/lookup/:accession") @Perm("specimens.read") accessionLookup(@CurrentUser() u: AuthUser, @Param("accession") accession: string) { return this.lookup.lookup(u, accession); }
  @Get("specimens/:id") @Perm("specimens.read") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.get(u.orgId, id); }
  @Get("specimens/:id/custody") @Perm("specimens.read") custody(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.custodyChain(u.orgId, id); }
  @Get("specimens/:id/label") @Perm("specimens.read") label(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.label(u.orgId, id); }
  @Get("orders/:orderId/labels") @Perm("specimens.read") orderLabels(@CurrentUser() u: AuthUser, @Param("orderId") orderId: string) { return this.svc.orderLabels(u.orgId, orderId); }
  @Post("specimens/:id/label/print") @Perm("specimens.label") print(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.markPrinted(u, id); }

  @Post("specimens/:id/label/reprint") @Perm("specimens.exception") @ZBody(Reprint) reprint(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reprint>) { return this.svc.reprintLabel(u, id, b.reason); }

  @Post("orders/:orderId/accession") @Perm("specimens.label") @ZBody(Accession) accession(@CurrentUser() u: AuthUser, @Param("orderId") orderId: string, @Body() b: z.infer<typeof Accession>) { return this.svc.accessionOrder(u, orderId, b.accessionNumber); }

  @Post("specimens/:id/collect") @Perm("specimens.collect") @ZBody(Transit) collect(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Transit>) { return this.svc.transition(u, id, "collect", b); }
  @Post("specimens/:id/transport") @Perm("specimens.collect") @ZBody(Transit) transport(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Transit>) { return this.svc.transition(u, id, "transport", b); }
  @Post("specimens/:id/receive") @Perm("specimens.receive") @ZBody(Transit) receive(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Transit>) { return this.svc.transition(u, id, "receive", b); }
  @Post("specimens/:id/process") @Perm("specimens.process") @ZBody(Transit) process(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Transit>) { return this.svc.transition(u, id, "process", b); }
  @Post("specimens/:id/store") @Perm("specimens.process") @ZBody(Transit) store(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Transit>) { return this.svc.transition(u, id, "store", b); }
  @Post("specimens/:id/dispose") @Perm("specimens.process") @ZBody(Transit) dispose(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Transit>) { return this.svc.transition(u, id, "dispose", b); }
  @Post("specimens/:id/aliquots") @Perm("specimens.process") @ZBody(Aliquot) aliquot(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Aliquot>) { return this.svc.aliquot(u, id, b.count, b.volumeMl); }
  @Post("specimens/:id/reject") @Perm("specimens.reject") @ZBody(Reject) reject(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reject>) { return this.svc.reject(u, id, b.reason, b.note); }
}
