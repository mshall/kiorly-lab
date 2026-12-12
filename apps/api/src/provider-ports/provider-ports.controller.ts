import { BadRequestException, Body, ConflictException, Controller, Get, Inject, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { providers } from "@kiorly/engines";
import { CurrentUser, Perm } from "../auth/decorators";
import type { AuthUser } from "../auth/auth.types";
import { ZBody, z } from "../common/zod";
import { ReconciliationService } from "../modules/business/reconciliation.service";
import { ProviderPortsService } from "./provider-ports.service";

const Pull = z.object({ accountRef: z.string().regex(/^[A-Za-z0-9_.:#-]{1,64}$/), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), import: z.boolean().optional(), idempotencyKey: z.string().min(8).max(80).optional() }).strict();
const Parse = z.object({ raw: z.string().min(10).max(200_000), protocol: z.enum(["hl7", "astm"]) }).strict();

/** Minor units to a decimal string with two places (integer maths, no float). */
const dec = (m: number) => `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 100)}.${String(Math.abs(m) % 100).padStart(2, "0")}`;

@ApiTags("ops")
@ApiBearerAuth()
@Controller()
export class ProviderPortsController {
  constructor(@Inject(ProviderPortsService) private readonly ports: ProviderPortsService, @Inject(ReconciliationService) private readonly recon: ReconciliationService) {}

  @Get("ops/providers") @Perm("settings.manage") status() { return this.ports.status(); }

  /**
   * E32 bank-statement feed into the existing reconciliation (CSV import stays). Pull returns a preview stamped with its provenance; `import: true` hands the transactions to the
   * same CSV import (same de-duplication by content hash) ONLY when the result is LIVE, so a fixture feed can never create reconcilable rows (never simulate success).
   */
  @Post("reconciliation/feed/pull") @Perm("finance.reconcile") @ZBody(Pull)
  async pull(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Pull>) {
    this.ports.assertEnabled("bank_feed");
    const r = await this.ports.run("bank_feed", providers.bank.bankFeedFamily, { tenantId: u.orgId, actor: u.staffId }, "fetchTransactions", {}, (p) => p.fetchTransactions({ accountRef: b.accountRef, from: b.from, to: b.to }));
    const txns = r.value.transactions;
    const preview = txns.map((t) => ({ date: t.bookingDate, direction: t.direction, amount: dec(t.direction === "CREDIT" ? t.amountMinor : -t.amountMinor), reference: t.remittance ?? "" }));
    const base = { provenance: r.provenance, adapterId: r.adapterId, fidelity: r.fidelity, realProviderVerified: r.realProviderVerified, transactions: txns.length, truncated: r.value.truncated };
    if (!b.import) return { ...base, imported: false, preview };
    try { providers.assertLive(r); } catch { throw new ConflictException({ code: "PROVIDER_NOT_LIVE", message: "A simulated or sandbox feed is a preview only and is never imported", provenance: r.provenance }); }
    if (!txns.length) throw new BadRequestException({ code: "STATEMENT_EMPTY" });
    const csv = ["date,amount,reference,description", ...preview.map((p) => `${p.date},${p.amount},${p.reference.replace(/[,\r\n]/g, " ")},bank-feed`)].join("\n");
    return { ...base, imported: true, statement: await this.recon.importCsv(u, csv, `bank-feed-${b.accountRef}-${b.from}-${b.to}.csv`) };
  }

  /** E45 analyser interface: parse one HL7 v2 ORU^R01 or ASTM E1394 message with the engine's parsers and build the acknowledgement. Parse only: nothing is written, the existing ingest path is unchanged. Patient names are never read. */
  @Post("analyzers/port/parse") @Perm("analyzers.ingest") @ZBody(Parse)
  async parse(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Parse>) {
    this.ports.assertEnabled("lab_analyser");
    if (b.protocol === "astm") {
      let message: providers.lab.LabResultMessage;
      try { message = providers.lab.parseAstm(b.raw); } catch { throw new BadRequestException({ code: "MESSAGE_NOT_PARSEABLE" }); }
      return { provenance: "SIMULATED" as const, protocol: "astm", message };
    }
    const r = await this.ports.run("lab_analyser", providers.lab.labAnalyserFamily, { tenantId: u.orgId, actor: u.staffId }, "ingestResult", {}, (p) => p.ingestResult({ raw: b.raw }));
    return { provenance: r.provenance, protocol: "hl7", message: r.value.message, ack: r.value.ack };
  }
}
