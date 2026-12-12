import { randomUUID } from "node:crypto";
import { APPEALABLE, workQueues } from "./insurance-queues";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { insuranceCore } from "@kiorly/engines";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { D, type Db } from "../../common/db";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { PrismaService } from "../../prisma/prisma.service";
import { toMinor } from "../../providers/kiorly-pay";

/**
 * E34 Insurance and Claims for the Lab on @kiorly/engines `insuranceCore`, as Pharmacy, Radiology and Dental use it: payer and plan registry, contracted
 * price lists (a plan list beats the payer list; no contracted price is never read as zero), patient/payer split, eligibility (MANUAL answer from the
 * payer or deterministic MOCK; a check never claims ELIGIBLE without an answer), and the claim lifecycle (draft from an invoice, pre-submission check,
 * submit once, review, payer decision per item, remittance, cancel, corrected resubmission) with denial tracking. The engine's ClaimBook, loaded with
 * the one stored claim, decides every move; this file is storage, tenancy, locking and permissions.
 *
 * Boundaries: payers are MANUAL or MOCK only (REAL refused until a payer sandbox exists). Claims track what a payer owes; money moves only through the
 * existing payer settlement (POST /invoices/:id/payments payer PAYER), which posts the E31 ledger, so a remittance never books money twice. Nothing goes
 * to Kiorly: InsuranceClaimStateChanged (contracts 1.56.0) has no LAB product yet (proposal in Docs/NEEDS_HUMAN.md). Flag lab.insurance_claims,
 * launch-locked, OFF by default.
 */
export const INSURANCE_FLAG = "lab.insurance_claims";
/** The engine's product list has no Lab yet (proposed); its rules do not depend on the product, which is only echoed into records. */
const LAB_PRODUCT = "LAB" as unknown as insuranceCore.InsuranceProduct;
type Claim = insuranceCore.InsuranceClaim;

const engine = <T>(f: () => T): T => {
  try { return f(); } catch (e) {
    if (e instanceof insuranceCore.InsuranceError) throw new UnprocessableEntityException({ code: e.code, message: e.message });
    throw e;
  }
};
/** The engine's claim book holding one stored claim (its rules decide every move). */
const bookWith = (c: Claim) => { const b = new insuranceCore.ClaimBook(); (b as unknown as { put(x: Claim): Claim }).put(c); return b; };
const day = (d?: string) => (d ?? new Date().toISOString()).slice(0, 10);

export interface PayerInput { name: string; mode: insuranceCore.PayerMode; currency: string; plans: insuranceCore.Plan[]; active?: boolean }
export interface PriceListInput { planRef?: string; currency: string; entries: insuranceCore.PriceEntry[] }
export interface EligibilityInput { patientId: string; payerRef: string; planRef?: string; memberRef: string; testIds?: string[]; validUntil?: string; manual?: { status: insuranceCore.EligibilityStatus; coveragePercent?: number; copayMinor?: number } }
export interface ClaimInput { invoiceId: string; payerRef: string; planRef?: string; memberRef: string; eligibilityCheckId?: string }

@Injectable()
export class InsuranceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
  ) {}

  private async gate(u: AuthUser) {
    const t = await this.prisma.tenant.findUnique({ where: { id: u.orgId }, select: { marketCode: true } });
    const d = this.flags.evaluate(INSURANCE_FLAG, { orgId: u.orgId, market: t?.marketCode });
    if (!d.enabled) throw new ForbiddenException({ code: "FEATURE_DISABLED", key: INSURANCE_FLAG, scope: d.scope });
  }

  private async registry(db: Db, orgId: string) {
    const reg = new insuranceCore.PayerRegistry();
    for (const p of await db.insurancePayer.findMany({ where: { orgId } })) reg.addPayer({ orgRef: orgId, payerRef: p.payerRef, name: p.name, mode: p.mode as insuranceCore.PayerMode, currency: p.currency, plans: p.plans as unknown as insuranceCore.Plan[], active: p.active });
    for (const l of await db.insurancePriceList.findMany({ where: { orgId } })) reg.setPriceList({ orgRef: orgId, payerRef: l.payerRef, ...(l.planRef ? { planRef: l.planRef } : {}), currency: l.currency, entries: l.entries as unknown as insuranceCore.PriceEntry[] });
    return reg;
  }

  // ----------------------------------------------------------------- payers and contracted prices
  async upsertPayer(u: AuthUser, payerRef: string, b: PayerInput) {
    await this.gate(u);
    if (!/^[a-z0-9_-]{2,60}$/.test(payerRef)) throw new BadRequestException({ code: "PAYER_REF_INVALID" });
    const payer = { orgRef: u.orgId, payerRef, name: b.name.trim(), mode: b.mode, currency: b.currency, plans: b.plans, active: b.active !== false };
    engine(() => new insuranceCore.PayerRegistry().addPayer(payer)); // REAL refused, plan rules checked by the engine
    const row = await this.prisma.insurancePayer.upsert({
      where: { orgId_payerRef: { orgId: u.orgId, payerRef } },
      create: { orgId: u.orgId, payerRef, name: payer.name, mode: payer.mode, currency: payer.currency, plans: payer.plans as never, active: payer.active },
      update: { name: payer.name, mode: payer.mode, currency: payer.currency, plans: payer.plans as never, active: payer.active },
    });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.payer_saved", entityType: "InsurancePayer", entityId: row.id, meta: { payerRef, mode: payer.mode, plans: payer.plans.length } });
    return { payerRef, name: row.name, mode: row.mode, currency: row.currency, plans: row.plans, active: row.active };
  }

  async listPayers(u: AuthUser) {
    await this.gate(u);
    const rows = await this.prisma.insurancePayer.findMany({ where: { orgId: u.orgId }, orderBy: { name: "asc" } });
    return rows.map((p) => ({ payerRef: p.payerRef, name: p.name, mode: p.mode, currency: p.currency, plans: p.plans, active: p.active }));
  }

  async setPriceList(u: AuthUser, payerRef: string, b: PriceListInput) {
    await this.gate(u);
    const reg = await this.registry(this.prisma, u.orgId);
    if (!reg.payer(u.orgId, payerRef)) throw new NotFoundException({ code: "PAYER_NOT_FOUND" });
    const list = { orgRef: u.orgId, payerRef, ...(b.planRef ? { planRef: b.planRef } : {}), currency: b.currency, entries: b.entries };
    engine(() => reg.setPriceList(list));
    await this.prisma.insurancePriceList.upsert({
      where: { orgId_payerRef_planRef: { orgId: u.orgId, payerRef, planRef: b.planRef ?? "" } },
      create: { orgId: u.orgId, payerRef, planRef: b.planRef ?? "", currency: b.currency, entries: b.entries as never },
      update: { currency: b.currency, entries: b.entries as never },
    });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.price_list_saved", entityType: "InsurancePayer", entityId: payerRef, meta: { planRef: b.planRef ?? null, entries: b.entries.length } });
    return { payerRef, planRef: b.planRef ?? null, entries: b.entries.length };
  }

  /** Contracted price of one test for a payer (and plan) on a date, and the payer / patient split. */
  async quote(u: AuthUser, q: { payerRef: string; planRef?: string; testId: string; on?: string }) {
    await this.gate(u);
    const reg = await this.registry(this.prisma, u.orgId);
    const price = reg.contractedPrice({ orgRef: u.orgId, payerRef: q.payerRef, ...(q.planRef ? { planRef: q.planRef } : {}), serviceRef: q.testId, on: day(q.on) });
    if (!price) throw new UnprocessableEntityException({ code: "NO_CONTRACTED_PRICE", message: "this payer has no contracted price for the test on that date (never assumed zero)" });
    const plan = q.planRef ? reg.plan(u.orgId, q.payerRef, q.planRef) : undefined;
    const share = insuranceCore.splitShare({ amountMinor: price.priceMinor, coverageBps: plan?.coverageBps ?? 0, ...(plan?.copayMinor !== undefined ? { copayMinor: plan.copayMinor } : {}), excluded: !!plan?.excludedServices?.includes(q.testId) });
    return { ...price, ...share, preauthRequired: !!plan?.preauthRequired?.includes(q.testId) };
  }

  // ----------------------------------------------------------------- eligibility
  async checkEligibility(u: AuthUser, b: EligibilityInput) {
    await this.gate(u);
    const reg = await this.registry(this.prisma, u.orgId);
    const payer = reg.payer(u.orgId, b.payerRef);
    if (!payer || !payer.active) throw new NotFoundException({ code: "PAYER_NOT_FOUND" });
    const patient = await this.prisma.patientRef.findFirst({ where: { id: b.patientId, orgId: u.orgId }, select: { id: true } });
    if (!patient) throw new NotFoundException({ code: "PATIENT_NOT_FOUND" });
    if (payer.mode === "MANUAL" && !b.manual) throw new UnprocessableEntityException({ code: "MANUAL_ANSWER_REQUIRED", message: "a MANUAL payer needs the answer the payer gave staff" });
    const plan = b.planRef ? reg.plan(u.orgId, b.payerRef, b.planRef) : undefined;
    const record = engine(() => insuranceCore.recordEligibility({
      checkId: `elig_${randomUUID()}`, product: LAB_PRODUCT, orgRef: u.orgId, patientRef: b.patientId, payer: { payerRef: b.payerRef, mode: payer.mode, ...(b.planRef ? { planRef: b.planRef } : {}), memberRef: b.memberRef },
      ...(b.testIds?.length ? { serviceRefs: b.testIds } : {}), currency: payer.currency, ...(b.validUntil ? { validUntil: b.validUntil } : {}), checkedAt: new Date().toISOString(),
      ...(payer.mode === "MANUAL" ? { manual: b.manual } : {}), ...(plan ? { plan } : {}),
    }));
    await this.prisma.insuranceEligibility.create({ data: { orgId: u.orgId, checkId: record.checkId, patientId: b.patientId, payerRef: b.payerRef, status: record.status, record: record as never, createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.eligibility_checked", entityType: "Patient", entityId: b.patientId, meta: { payerRef: b.payerRef, mode: payer.mode, status: record.status } });
    return { checkId: record.checkId, status: record.status, coveragePercent: record.coveragePercent ?? null, copayMinor: record.copayMinor ?? null, validUntil: record.validUntil ?? null };
  }

  // ----------------------------------------------------------------- claims
  /** Draft claim from an issued invoice (one item per line, the test as service). Idempotent on the Idempotency-Key: a retried create returns the same claim. */
  async createClaim(u: AuthUser, b: ClaimInput, idemKey: string | undefined) {
    await this.gate(u);
    if (!idemKey) throw new BadRequestException({ code: "IDEMPOTENCY_KEY_REQUIRED" });
    const prior = await this.prisma.insuranceClaim.findUnique({ where: { orgId_idempotencyKey: { orgId: u.orgId, idempotencyKey: idemKey } } });
    if (prior) {
      if (prior.invoiceId !== b.invoiceId || prior.payerRef !== b.payerRef) throw new ConflictException({ code: "IDEMPOTENCY_KEY_REUSED" });
      return { ...this.view(prior.data as unknown as Claim), replayed: true };
    }
    const inv = await this.prisma.invoice.findFirst({ where: { id: b.invoiceId, orgId: u.orgId }, include: { lines: true, order: { select: { patientId: true } } } });
    if (!inv) throw new NotFoundException({ code: "INVOICE_NOT_FOUND" });
    if (inv.status === "VOID" || inv.status === "DRAFT") throw new ConflictException({ code: "INVOICE_NOT_CLAIMABLE", status: inv.status });
    if (!inv.order?.patientId) throw new UnprocessableEntityException({ code: "INVOICE_HAS_NO_PATIENT" });
    const reg = await this.registry(this.prisma, u.orgId);
    const payer = reg.payer(u.orgId, b.payerRef);
    if (!payer || !payer.active) throw new NotFoundException({ code: "PAYER_NOT_FOUND" });
    if (payer.currency !== inv.currency) throw new UnprocessableEntityException({ code: "CURRENCY_MISMATCH" });
    if (b.eligibilityCheckId && !(await this.prisma.insuranceEligibility.findFirst({ where: { orgId: u.orgId, checkId: b.eligibilityCheckId, patientId: inv.order.patientId } }))) throw new NotFoundException({ code: "ELIGIBILITY_NOT_FOUND" });
    const items = inv.lines.map((l) => ({ serviceRef: l.testId ?? `line:${l.id}`, quantity: l.quantity, amountMinor: toMinor(D(l.lineTotal).toFixed(2), inv.currency) }));
    const claim = engine(() => new insuranceCore.ClaimBook().create({
      claimId: `clm_${randomUUID()}`, idempotencyKey: idemKey, product: LAB_PRODUCT, orgRef: u.orgId, patientRef: inv.order!.patientId, payer: { payerRef: b.payerRef, mode: payer.mode, ...(b.planRef ? { planRef: b.planRef } : {}), memberRef: b.memberRef },
      invoiceRef: inv.id, items, currency: inv.currency, updatedAt: new Date().toISOString(),
    }));
    try {
      await this.prisma.insuranceClaim.create({ data: { orgId: u.orgId, claimId: claim.claimId, idempotencyKey: idemKey, invoiceId: inv.id, patientId: claim.patientRef, payerRef: b.payerRef, ...this.columns(claim), data: claim as never } });
    } catch (e) { // a racing create with the same key: return the winner
      const winner = await this.prisma.insuranceClaim.findUnique({ where: { orgId_idempotencyKey: { orgId: u.orgId, idempotencyKey: idemKey } } });
      if (winner) return { ...this.view(winner.data as unknown as Claim), replayed: true };
      throw e;
    }
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.claim_created", entityType: "InsuranceClaim", entityId: claim.claimId, meta: { invoiceId: inv.id, payerRef: b.payerRef, totalMinor: claim.totalMinor } });
    return { ...this.view(claim), replayed: false };
  }

  /** Pre-submission check (advisory): pre-authorisation, exclusions, contracted prices, eligibility. */
  async checkClaim(u: AuthUser, claimId: string, eligibilityCheckId?: string) {
    await this.gate(u);
    const row = await this.must(this.prisma, u.orgId, claimId);
    const claim = row.data as unknown as Claim;
    const elig = eligibilityCheckId ? await this.prisma.insuranceEligibility.findFirst({ where: { orgId: u.orgId, checkId: eligibilityCheckId, patientId: row.patientId } }) : null;
    if (eligibilityCheckId && !elig) throw new NotFoundException({ code: "ELIGIBILITY_NOT_FOUND" });
    return insuranceCore.checkClaim(claim, { registry: await this.registry(this.prisma, u.orgId), serviceDate: day(claim.updatedAt), ...(elig ? { eligibility: elig.record as unknown as insuranceCore.EligibilityRecord } : {}) });
  }

  /** Sent once: a repeat for a claim already with the payer is a no-op; a cancelled or rejected claim is never sent (a rejection is corrected by resubmission). */
  submit(u: AuthUser, claimId: string) {
    return this.move(u, claimId, "submitted", (b, c, at) => {
      if (c.status === "CANCELLED" || c.status === "REJECTED") throw new ConflictException({ code: "CLAIM_NOT_SUBMITTABLE", status: c.status });
      return b.submit(u.orgId, c.claimId, at, u.staffId);
    });
  }
  inReview(u: AuthUser, claimId: string) { return this.move(u, claimId, "in_review", (b, c, at) => b.inReview(u.orgId, c.claimId, at)); }
  cancel(u: AuthUser, claimId: string) { return this.move(u, claimId, "cancelled", (b, c, at) => b.cancel(u.orgId, c.claimId, at, u.staffId)); }
  /** The payer's decision per item. A MOCK payer's decision may be taken from the engine's deterministic mock (never for MANUAL payers). */
  adjudicate(u: AuthUser, claimId: string, d: { approvedMinor?: number[]; rejectionCode?: string; mock?: boolean }) {
    return this.move(u, claimId, "adjudicated", (b, c, at) => {
      if (d.mock && c.payer.mode !== "MOCK") throw new UnprocessableEntityException({ code: "MOCK_DECISION_FOR_MOCK_PAYER_ONLY" });
      const decision = d.mock ? insuranceCore.mockAdjudication(c) : { approvedMinor: d.approvedMinor ?? [], ...(d.rejectionCode ? { rejectionCode: d.rejectionCode } : {}) };
      return b.adjudicate(u.orgId, c.claimId, { ...decision, at, byRef: u.staffId });
    });
  }
  /** Remittance advice: what the payer paid. Records it on the claim only; the money itself is booked as a payer settlement payment. */
  remit(u: AuthUser, claimId: string, r: { paidMinor: number; remittanceRef: string }) {
    return this.move(u, claimId, "remitted", (b, c, at) => b.remit(u.orgId, c.claimId, { ...r, at, byRef: u.staffId }));
  }

  /** A corrected claim for a rejected one (new claim, link to the original, which stays REJECTED). */
  async resubmit(u: AuthUser, claimId: string, idemKey: string | undefined) {
    await this.gate(u);
    if (!idemKey) throw new BadRequestException({ code: "IDEMPOTENCY_KEY_REQUIRED" });
    return this.prisma.$transaction(async (tx) => {
      const prior = await tx.insuranceClaim.findUnique({ where: { orgId_idempotencyKey: { orgId: u.orgId, idempotencyKey: idemKey } } });
      if (prior) return { ...this.view(prior.data as unknown as Claim), replayed: true };
      const row = await this.lock(tx, u.orgId, claimId);
      const orig = row.data as unknown as Claim;
      const fresh = engine(() => bookWith(orig).resubmit(u.orgId, orig.claimId, { claimId: `clm_${randomUUID()}`, idempotencyKey: idemKey, items: orig.items.map(({ approvedMinor: _a, ...i }) => i), updatedAt: new Date().toISOString() }));
      await tx.insuranceClaim.create({ data: { orgId: u.orgId, claimId: fresh.claimId, idempotencyKey: idemKey, invoiceId: row.invoiceId, patientId: row.patientId, payerRef: row.payerRef, ...this.columns(fresh), data: fresh as never } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.claim_resubmitted", entityType: "InsuranceClaim", entityId: fresh.claimId, meta: { resubmissionOf: orig.claimId } }, tx);
      return { ...this.view(fresh), replayed: false };
    });
  }

  async listClaims(u: AuthUser, q: { status?: string; invoiceId?: string }) {
    await this.gate(u);
    const rows = await this.prisma.insuranceClaim.findMany({ where: { orgId: u.orgId, ...(q.status ? { status: q.status } : {}), ...(q.invoiceId ? { invoiceId: q.invoiceId } : {}) }, orderBy: { createdAt: "desc" }, take: 300 });
    return rows.map((r) => this.view(r.data as unknown as Claim));
  }
  async getClaim(u: AuthUser, claimId: string) { await this.gate(u); return this.view((await this.must(this.prisma, u.orgId, claimId)).data as unknown as Claim); }

  /** What the claims desk has to act on, oldest first. */
  async queues(u: AuthUser) {
    await this.gate(u);
    // ponytail: newest 2000; page when an organisation outgrows it. Lab keeps no pre-authorisation records, so that queue stays empty.
    const claims = await this.prisma.insuranceClaim.findMany({ where: { orgId: u.orgId }, orderBy: { createdAt: "desc" }, take: 2000 });
    return workQueues(claims.map((r) => { const c = r.data as unknown as Claim; return { claimId: c.claimId, payerRef: r.payerRef, currency: c.currency, status: c.status, totalMinor: c.totalMinor, approvedMinor: c.approvedMinor, paidMinor: c.paidMinor, since: [...c.history].reverse().find((h) => h.status === c.status)?.at ?? r.createdAt.toISOString() }; }),
      [], new Date().toISOString().slice(0, 10), await this.openAppeals(u.orgId, claims.map((r) => ({ claimId: r.claimId, payerRef: r.payerRef, status: r.status }))));
  }

  private async openAppeals(orgId: string, claims: { claimId: string; payerRef: string; status: string }[]) {
    const byId = new Map(claims.map((c) => [c.claimId, c]));
    return (await this.prisma.claimAppeal.findMany({ where: { orgId, outcome: null } })).flatMap((a) => { const c = byId.get(a.claimId); return c ? [{ id: c.claimId, payerRef: c.payerRef, status: c.status, since: a.filedAt.toISOString() }] : []; });
  }

  async appeals(u: AuthUser, claimId: string) {
    await this.gate(u);
    return this.prisma.claimAppeal.findMany({ where: { orgId: u.orgId, claimId }, orderBy: { filedAt: "desc" } });
  }

  /** Records that the payer's answer is disputed. No amount changes: what the payer then decides is recorded on the claim as usual. */
  async fileAppeal(u: AuthUser, claimId: string, reason: string) {
    await this.gate(u);
    return this.prisma.$transaction(async (tx) => {
      const claim = await this.lock(tx, u.orgId, claimId);
      if (!APPEALABLE.includes(claim.status)) throw new ConflictException({ code: "CLAIM_NOT_APPEALABLE" });
      if (await tx.claimAppeal.findFirst({ where: { orgId: u.orgId, claimId, outcome: null } })) throw new ConflictException({ code: "APPEAL_ALREADY_OPEN" });
      const a = await tx.claimAppeal.create({ data: { orgId: u.orgId, claimId, reason, filedBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.appeal_filed", entityType: "InsuranceClaim", entityId: claimId, meta: { appealId: a.id } }, tx);
      return a;
    });
  }

  async decideAppeal(u: AuthUser, id: string, outcome: "UPHELD" | "OVERTURNED" | "WITHDRAWN", note?: string) {
    await this.gate(u);
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.claimAppeal.updateMany({ where: { id, orgId: u.orgId, outcome: null }, data: { outcome, outcomeNote: note ?? null, decidedBy: u.staffId, decidedAt: new Date() } });
      if (!done.count) throw new ConflictException({ code: "APPEAL_NOT_OPEN" });
      const a = await tx.claimAppeal.findFirstOrThrow({ where: { id, orgId: u.orgId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "insurance.appeal_decided", entityType: "InsuranceClaim", entityId: a.claimId, meta: { appealId: id, outcome } }, tx);
      return a;
    });
  }

  /** Denials and remittances in one currency: rejected by reason code, partial denials, short payments, still owed by payers. */
  async denials(u: AuthUser, currency: string) {
    await this.gate(u);
    const rows = await this.prisma.insuranceClaim.findMany({ where: { orgId: u.orgId, currency } });
    return insuranceCore.denialSummary(rows.map((r) => r.data as unknown as Claim), currency);
  }

  // ----------------------------------------------------------------- internals
  /** One move under a row lock: parallel moves of one claim are serialised and each is decided by the engine on the latest state. */
  private async move(u: AuthUser, claimId: string, verb: string, f: (b: insuranceCore.ClaimBook, c: Claim, at: string) => Claim) {
    await this.gate(u);
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, u.orgId, claimId);
      const before = row.data as unknown as Claim;
      const after = engine(() => f(bookWith(before), before, new Date().toISOString()));
      if (after.history.length === before.history.length && after.status === before.status) return this.view(after); // a no-op (e.g. a second submit)
      await tx.insuranceClaim.update({ where: { id: row.id }, data: { ...this.columns(after), data: after as never } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: `insurance.claim_${verb}`, entityType: "InsuranceClaim", entityId: claimId, meta: { from: before.status, to: after.status } }, tx);
      return this.view(after);
    });
  }
  private async lock(tx: Db, orgId: string, claimId: string) {
    await tx.$queryRaw`SELECT id FROM "InsuranceClaim" WHERE "orgId" = ${orgId} AND "claimId" = ${claimId} FOR UPDATE`;
    return this.must(tx, orgId, claimId);
  }
  private async must(db: Db, orgId: string, claimId: string) {
    const row = await db.insuranceClaim.findUnique({ where: { orgId_claimId: { orgId, claimId } } });
    if (!row) throw new NotFoundException({ code: "CLAIM_NOT_FOUND" });
    return row;
  }
  private columns(c: Claim) {
    return { status: c.status, currency: c.currency, totalMinor: c.totalMinor, approvedMinor: c.approvedMinor ?? null, paidMinor: c.paidMinor ?? null };
  }
  /** What staff see: no member number (it stays on the stored claim for the payer, never in lists or logs). */
  private view(c: Claim) {
    const { payer, ...rest } = c;
    return { ...rest, payer: { payerRef: payer.payerRef, mode: payer.mode, ...(payer.planRef ? { planRef: payer.planRef } : {}) } };
  }
}
