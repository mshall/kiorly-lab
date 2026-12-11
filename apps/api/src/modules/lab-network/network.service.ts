import { ConsentService } from "../consent/consent.service";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { D } from "../../common/db";
import type { Db } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";
import { ParticipationService } from "../compliance/participation.service";
import { OrdersService } from "../orders/orders.service";
import { SpecimensService } from "../specimens/specimens.service";
import { CustodyService } from "../specimens/custody.service";
import { invoiceStatus, nextReferralStatus, outstanding, round2, referralActor, type ReferralAction } from "./network.logic";

const DAY = 86_400_000;
type Line = { fromOrderItemId: string; senderTestCode: string; partnerTestCode: string; nameEn: string; price: number };
const SHIPPABLE = ["COLLECTED", "RECEIVED", "PROCESSING", "STORED"];

/**
 * Lab Network (L-P1-5, ADR-089). Partner laboratories are tenants of the same platform. Every action needs the B2B referral switch ON and a facility that is not suspended,
 * expired or revoked, on BOTH sides. A laboratory sees only its own side of a referral: the sender never sees the performing lab's internals, the performing lab sees only
 * the minimum patient data the recorded consent allows. Records are never deleted when a switch is turned off.
 */
@Injectable()
export class NetworkService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ParticipationService) private readonly participation: ParticipationService,
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(SpecimensService) private readonly specimens: SpecimensService,
    @Inject(CustodyService) private readonly custody: CustodyService,
    @Optional() @Inject(ConsentService) private readonly consent?: ConsentService,
  ) {}

  private async orgName(orgId: string) { return (await this.prisma.tenant.findUnique({ where: { id: orgId }, select: { name: true } }))?.name ?? "?"; }
  private async ev(db: Db, referralId: string, orgId: string, actorId: string | null, type: string, note?: string) { await db.referralEvent.create({ data: { referralId, orgId, actorId, type, note: note?.slice(0, 300) } }); }

  /** Both sides must be allowed to act. The counterparty gets one neutral answer so the Network does not leak who is a member. */
  private async gate(me: string, partner: string) {
    await this.participation.assertB2b(me);
    try { await this.participation.assertB2b(partner); } catch { throw new ConflictException({ code: "PARTNER_NOT_AVAILABLE" }); }
  }
  private async partnership(me: string, id: string) {
    const p = await this.prisma.labPartnership.findFirst({ where: { id, OR: [{ orgA: me }, { orgB: me }] } });
    if (!p) throw new NotFoundException({ code: "PARTNERSHIP_NOT_FOUND" });
    return { p, partnerOrgId: p.orgA === me ? p.orgB : p.orgA };
  }
  private async activePartner(me: string, partnerId: string) {
    const { p, partnerOrgId } = await this.partnership(me, partnerId);
    if (p.status !== "ACTIVE") throw new ConflictException({ code: "PARTNERSHIP_NOT_ACTIVE", status: p.status });
    await this.gate(me, partnerOrgId);
    return partnerOrgId;
  }

  // ---------------------------------------------------------------- partners
  async invite(u: AuthUser, partnerSlug: string, note?: string) {
    await this.participation.assertB2b(u.orgId);
    const t = await this.prisma.tenant.findFirst({ where: { slug: partnerSlug.toLowerCase() } });
    const ok = t && t.id !== u.orgId && (await this.participation.assertB2b(t.id).then(() => true, () => false));
    if (!t || !ok) throw new NotFoundException({ code: "PARTNER_NOT_AVAILABLE", message: "no laboratory with that code is open to referrals" });
    const [orgA, orgB] = [u.orgId, t.id];
    const existing = await this.prisma.labPartnership.findFirst({ where: { OR: [{ orgA, orgB }, { orgA: orgB, orgB: orgA }] } });
    if (existing && existing.status !== "ENDED") throw new ConflictException({ code: "PARTNERSHIP_EXISTS", status: existing.status });
    const row = existing ? await this.prisma.labPartnership.update({ where: { id: existing.id }, data: { orgA, orgB, status: "INVITED", invitedBy: u.staffId, invitedAt: new Date(), acceptedBy: null, acceptedAt: null, endedBy: null, endedAt: null, note } }) : await this.prisma.labPartnership.create({ data: { orgA, orgB, invitedBy: u.staffId, note } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.invite", entityType: "LabPartnership", entityId: row.id });
    return this.partnerView(u.orgId, row);
  }
  private async partnerView(me: string, p: { id: string; orgA: string; orgB: string; status: string; invitedAt: Date; acceptedAt: Date | null }) {
    const other = p.orgA === me ? p.orgB : p.orgA;
    return { id: p.id, partnerName: await this.orgName(other), direction: p.orgA === me ? "INVITED_BY_ME" : "INVITED_ME", status: p.status, invitedAt: p.invitedAt, acceptedAt: p.acceptedAt };
  }
  async partners(me: string) { const rows = await this.prisma.labPartnership.findMany({ where: { OR: [{ orgA: me }, { orgB: me }] }, orderBy: { invitedAt: "desc" } }); return Promise.all(rows.map((r) => this.partnerView(me, r))); }
  async respond(u: AuthUser, id: string, action: "ACCEPT" | "DECLINE" | "SUSPEND" | "END") {
    const { p } = await this.partnership(u.orgId, id);
    if (action === "ACCEPT" || action === "DECLINE") {
      if (p.status !== "INVITED") throw new ConflictException({ code: "NOT_INVITED", status: p.status });
      if (p.orgB !== u.orgId) throw new ForbiddenException({ code: "ONLY_THE_INVITED_LAB_ANSWERS" });
      if (action === "ACCEPT") await this.participation.assertB2b(u.orgId);
      const row = await this.prisma.labPartnership.update({ where: { id }, data: action === "ACCEPT" ? { status: "ACTIVE", acceptedBy: u.staffId, acceptedAt: new Date() } : { status: "ENDED", endedBy: u.staffId, endedAt: new Date() } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: `network.${action.toLowerCase()}`, entityType: "LabPartnership", entityId: id });
      return this.partnerView(u.orgId, row);
    }
    if (!["ACTIVE", "SUSPENDED"].includes(p.status) && action === "SUSPEND") throw new ConflictException({ code: "NOT_ACTIVE", status: p.status });
    const row = await this.prisma.labPartnership.update({ where: { id }, data: action === "SUSPEND" ? { status: "SUSPENDED" } : { status: "ENDED", endedBy: u.staffId, endedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: `network.${action.toLowerCase()}`, entityType: "LabPartnership", entityId: id });
    return this.partnerView(u.orgId, row);
  }

  // ------------------------------------------------------------ offers, quotes
  async setOffer(u: AuthUser, b: { testCode: string; price: number; tatHours?: number; active?: boolean }) {
    await this.participation.assertB2b(u.orgId);
    const code = b.testCode.toUpperCase();
    const t = await this.prisma.testDefinition.findFirst({ where: { orgId: u.orgId, code, active: true, archivedAt: null } });
    if (!t) throw new NotFoundException({ code: "TEST_NOT_FOUND" });
    const row = await this.prisma.networkOffer.upsert({ where: { orgId_testCode: { orgId: u.orgId, testCode: code } }, create: { orgId: u.orgId, testCode: code, nameEn: t.nameEn, price: b.price, tatHours: b.tatHours, active: b.active ?? true, updatedBy: u.staffId }, update: { price: b.price, tatHours: b.tatHours, active: b.active ?? true, updatedBy: u.staffId, nameEn: t.nameEn } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.offer", entityType: "NetworkOffer", entityId: row.id, meta: { testCode: code } });
    return { ...row, price: D(row.price) };
  }
  async myOffers(orgId: string) { return (await this.prisma.networkOffer.findMany({ where: { orgId }, orderBy: { testCode: "asc" } })).map((o) => ({ ...o, price: D(o.price) })); }
  async partnerOffers(u: AuthUser, partnerId: string) {
    const other = await this.activePartner(u.orgId, partnerId);
    return (await this.prisma.networkOffer.findMany({ where: { orgId: other, active: true }, orderBy: { testCode: "asc" } })).map((o) => ({ testCode: o.testCode, nameEn: o.nameEn, price: D(o.price), currency: o.currency, tatHours: o.tatHours }));
  }
  async quote(u: AuthUser, b: { partnerId: string; lines: { senderTestCode: string; partnerTestCode: string }[] }) {
    const other = await this.activePartner(u.orgId, b.partnerId);
    const offers = await this.prisma.networkOffer.findMany({ where: { orgId: other, active: true, testCode: { in: b.lines.map((l) => l.partnerTestCode.toUpperCase()) } } });
    const missing = b.lines.filter((l) => !offers.some((o) => o.testCode === l.partnerTestCode.toUpperCase())).map((l) => l.partnerTestCode);
    if (missing.length) throw new UnprocessableEntityException({ code: "TEST_NOT_OFFERED", missing });
    const lines = b.lines.map((l) => { const o = offers.find((x) => x.testCode === l.partnerTestCode.toUpperCase())!; return { senderTestCode: l.senderTestCode.toUpperCase(), partnerTestCode: o.testCode, nameEn: o.nameEn, price: D(o.price), tatHours: o.tatHours }; });
    const total = round2(lines.reduce((a, l) => a + l.price, 0));
    const q = await this.prisma.networkQuotation.create({ data: { fromOrgId: u.orgId, toOrgId: other, lines: lines as unknown as Prisma.InputJsonValue, total, currency: offers[0]!.currency, validUntil: new Date(Date.now() + 7 * DAY), createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.quote", entityType: "NetworkQuotation", entityId: q.id, meta: { total } });
    return { id: q.id, lines, total, currency: q.currency, validUntil: q.validUntil };
  }

  // --------------------------------------------------------------- referrals
  private async nextNumber(db: Db, orgId: string) { const n = await db.referralOrder.count({ where: { fromOrgId: orgId } }); return `REF-${new Date().getUTCFullYear()}-${orgId.slice(-5).toUpperCase()}-${String(n + 1).padStart(5, "0")}`; }

  async createReferral(u: AuthUser, b: { partnerId: string; orderId: string; quotationId: string; specimenIds: string[]; consentRecorded: boolean; manifestId?: string; clinicalInfo?: string }) {
    const other = await this.activePartner(u.orgId, b.partnerId);
    if (!b.consentRecorded) throw new BadRequestException({ code: "PATIENT_CONSENT_REQUIRED", message: "the patient's consent to share data with the performing laboratory must be recorded" });
    const q = await this.prisma.networkQuotation.findFirst({ where: { id: b.quotationId, fromOrgId: u.orgId, toOrgId: other } });
    if (!q) throw new NotFoundException({ code: "QUOTATION_NOT_FOUND" });
    if (q.validUntil < new Date()) throw new ConflictException({ code: "QUOTATION_EXPIRED" });
    const order = await this.prisma.labOrder.findFirst({ where: { id: b.orderId, orgId: u.orgId }, include: { patient: true, items: { include: { test: true } } } });
    if (!order) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    if (order.status === "CANCELLED") throw new ConflictException({ code: "ORDER_CANCELLED" });
    await this.consent?.assert(u.orgId, order.patientId, other, "demographics"); // E19: purpose-bound consent for this patient and partner (off by default)
    const qLines = q.lines as unknown as { senderTestCode: string; partnerTestCode: string; nameEn: string; price: number }[];
    const lines: Line[] = [];
    for (const ql of qLines) {
      const it = order.items.find((i) => i.test.code === ql.senderTestCode && i.status === "PENDING");
      if (!it) throw new UnprocessableEntityException({ code: "ORDER_ITEM_NOT_REFERRABLE", testCode: ql.senderTestCode, message: "the test is not on this order or has already started" });
      if (await this.prisma.referralOrder.findFirst({ where: { fromOrgId: u.orgId, status: { notIn: ["REJECTED", "FAILED", "CANCELLED"] }, lines: { path: [], array_contains: [{ fromOrderItemId: it.id }] } }, select: { id: true } })) throw new ConflictException({ code: "ALREADY_REFERRED", testCode: ql.senderTestCode });
      lines.push({ fromOrderItemId: it.id, senderTestCode: ql.senderTestCode, partnerTestCode: ql.partnerTestCode, nameEn: ql.nameEn, price: ql.price });
    }
    const specs = await this.prisma.specimen.findMany({ where: { id: { in: b.specimenIds }, orgId: u.orgId, orderId: b.orderId } });
    if (!specs.length || specs.length !== new Set(b.specimenIds).size) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
    const bad = specs.filter((s) => !SHIPPABLE.includes(s.status));
    if (bad.length) throw new UnprocessableEntityException({ code: "SPECIMEN_NOT_SHIPPABLE", specimens: bad.map((s) => ({ id: s.id, status: s.status })) });
    if (b.manifestId && !(await this.prisma.transportManifest.findFirst({ where: { id: b.manifestId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "MANIFEST_NOT_FOUND" });
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.referralOrder.create({ data: { number: await this.nextNumber(tx, u.orgId), fromOrgId: u.orgId, toOrgId: other, fromOrderId: order.id, quotationId: q.id, lines: lines as unknown as Prisma.InputJsonValue, patientSnapshot: { fullName: order.patient.fullName, dateOfBirth: order.patient.dateOfBirth?.toISOString().slice(0, 10) ?? null, sex: order.patient.sex, externalId: order.patient.externalId ?? order.patient.id } as Prisma.InputJsonValue, consentRecorded: true, clinicalInfo: b.clinicalInfo ?? order.clinicalInfo, priority: order.priority, manifestId: b.manifestId, createdBy: u.staffId, specimens: { create: specs.map((s) => ({ fromSpecimenId: s.id, fromGlobalId: s.globalId, specimenType: s.specimenType })) } } });
      await this.ev(tx, r.id, u.orgId, u.staffId, "CREATED");
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.referral_create", entityType: "ReferralOrder", entityId: r.id, meta: { tests: lines.length, specimens: specs.length } }, tx);
      return r;
    });
    return this.view(u.orgId, row.id);
  }

  private async step(u: AuthUser, id: string, action: ReferralAction, extra: { rejectReason?: string; failReason?: string } = {}, side?: "SENDER" | "PERFORMER") {
    const r = await this.prisma.referralOrder.findFirst({ where: { id, OR: [{ fromOrgId: u.orgId }, { toOrgId: u.orgId, status: { not: "DRAFT" } }] } });
    if (!r) throw new NotFoundException({ code: "REFERRAL_NOT_FOUND" });
    const need = side ?? referralActor(action);
    if ((need === "SENDER" && r.fromOrgId !== u.orgId) || (need === "PERFORMER" && r.toOrgId !== u.orgId)) throw new ForbiddenException({ code: "NOT_YOUR_SIDE_OF_THE_REFERRAL" });
    const to = nextReferralStatus(r.status, action);
    if (!to) throw new ConflictException({ code: "ILLEGAL_REFERRAL_TRANSITION", from: r.status, action });
    await this.gate(r.fromOrgId === u.orgId ? r.fromOrgId : r.toOrgId, r.fromOrgId === u.orgId ? r.toOrgId : r.fromOrgId);
    return { r, to };
  }
  async send(u: AuthUser, id: string) {
    const { r, to } = await this.step(u, id, "SEND");
    if (this.consent?.enabled()) { // E19: consent can be revoked between draft and send
      const o = await this.prisma.labOrder.findFirst({ where: { id: r.fromOrderId, orgId: u.orgId }, select: { patientId: true } });
      if (o) await this.consent.assert(u.orgId, o.patientId, r.toOrgId, "demographics");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.referralOrder.update({ where: { id }, data: { status: to, sentAt: new Date() } });
      const items = (r.lines as unknown as Line[]).map((l) => l.fromOrderItemId);
      await tx.orderItem.updateMany({ where: { id: { in: items }, status: "PENDING" }, data: { status: "IN_PROGRESS" } }); // the test is now being done elsewhere
      await this.ev(tx, id, u.orgId, u.staffId, "SENT");
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.referral_send", entityType: "ReferralOrder", entityId: id }, tx);
    });
    return this.view(u.orgId, id);
  }
  async cancel(u: AuthUser, id: string, reason?: string) {
    const { r, to } = await this.step(u, id, "CANCEL");
    await this.prisma.$transaction(async (tx) => {
      await tx.referralOrder.update({ where: { id }, data: { status: to, closedAt: new Date() } });
      if (r.status !== "DRAFT") await tx.orderItem.updateMany({ where: { id: { in: (r.lines as unknown as Line[]).map((l) => l.fromOrderItemId) }, status: "IN_PROGRESS" }, data: { status: "PENDING" } });
      await this.ev(tx, id, u.orgId, u.staffId, "CANCELLED", reason);
    });
    return this.view(u.orgId, id);
  }
  async answer(u: AuthUser, id: string, accept: boolean, reason?: string) {
    if (!accept && !(reason?.trim().length)) throw new BadRequestException({ code: "REASON_REQUIRED" });
    const { r, to } = await this.step(u, id, accept ? "ACCEPT" : "REJECT");
    await this.prisma.$transaction(async (tx) => {
      await tx.referralOrder.update({ where: { id }, data: accept ? { status: to, acceptedAt: new Date() } : { status: to, rejectReason: reason, closedAt: new Date() } });
      if (!accept) await tx.orderItem.updateMany({ where: { id: { in: (r.lines as unknown as Line[]).map((l) => l.fromOrderItemId) }, status: "IN_PROGRESS" }, data: { status: "PENDING" } });
      await this.ev(tx, id, u.orgId, u.staffId, accept ? "ACCEPTED" : "REJECTED", reason);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: accept ? "network.referral_accept" : "network.referral_reject", entityType: "ReferralOrder", entityId: id }, tx);
    });
    return this.view(u.orgId, id);
  }

  /**
   * The performing laboratory receives the specimens: every sender specimen must be scanned by its GLOBAL id (chain of custody across laboratories). Any specimen reported unsuitable
   * fails the referral (the sender is told and recollects). Otherwise a receiving order is created from the quotation tests, the specimens enter the lab's normal flow
   * and nothing about QC, validation or release is bypassed.
   */
  async receive(u: AuthUser, id: string, b: { scannedGlobalIds: string[]; temperatureC?: number; unsuitable?: { globalId: string; reason: string }[] }) {
    const { r } = await this.step(u, id, "RECEIVE");
    const rs = await this.prisma.referralSpecimen.findMany({ where: { referralId: id } });
    const missing = rs.filter((s) => !b.scannedGlobalIds.includes(s.fromGlobalId)).map((s) => s.fromGlobalId);
    const foreign = b.scannedGlobalIds.filter((g) => !rs.some((s) => s.fromGlobalId === g));
    if (missing.length || foreign.length) throw new ConflictException({ code: "SPECIMEN_SCAN_MISMATCH", missing, unexpected: foreign });
    if (b.unsuitable?.length) {
      await this.prisma.$transaction(async (tx) => {
        for (const x of b.unsuitable!) await tx.referralSpecimen.updateMany({ where: { referralId: id, fromGlobalId: x.globalId }, data: { receivedAt: new Date(), condition: "UNSUITABLE", rejectReason: x.reason.slice(0, 200) } });
        await tx.referralOrder.update({ where: { id }, data: { status: "FAILED", failReason: b.unsuitable!.map((x) => x.reason).join("; ").slice(0, 300), closedAt: new Date() } });
        await tx.orderItem.updateMany({ where: { id: { in: (r.lines as unknown as Line[]).map((l) => l.fromOrderItemId) }, status: "IN_PROGRESS" }, data: { status: "PENDING" } });
        await this.ev(tx, id, u.orgId, u.staffId, "FAILED_AT_RECEIPT", b.unsuitable!.map((x) => `${x.globalId}: ${x.reason}`).join("; "));
        await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.referral_failed", entityType: "ReferralOrder", entityId: id, meta: { unsuitable: b.unsuitable!.length } }, tx);
      });
      return this.view(u.orgId, id);
    }
    const snap = r.patientSnapshot as { fullName: string; dateOfBirth: string | null; sex: string; externalId: string };
    const senderName = await this.orgName(r.fromOrgId);
    const lines = r.lines as unknown as Line[];
    const created = await this.orders.create(u, {
      source: "NETWORK_REFERRAL", sourceRef: r.number, patient: { fullName: snap.fullName, dateOfBirth: snap.dateOfBirth ?? undefined, sex: snap.sex as "M", externalId: snap.externalId }, testCodes: lines.map((l) => l.partnerTestCode),
      priority: r.priority as "ROUTINE", referringDoctorName: `Referred by ${senderName}`, referringDoctorRef: r.number, clinicalInfo: r.clinicalInfo ?? undefined, consentChannels: ["LAB_NETWORK"], // results go back to the sending laboratory through the referral
    });
    await this.prisma.$transaction(async (tx) => {
      // identity was verified by the sending laboratory; the performing laboratory records that it relies on the sender's attestation
      await tx.labOrder.update({ where: { id: created.order.id }, data: { referralId: id, identityVerified: true } });
      await tx.referralSpecimen.updateMany({ where: { referralId: id }, data: { receivedAt: new Date(), condition: "OK" } });
      await tx.referralOrder.update({ where: { id }, data: { status: "RECEIVED", receivedAt: new Date(), receivingOrderId: created.order.id } });
      await this.ev(tx, id, u.orgId, u.staffId, "RECEIVED", `${rs.length} specimen(s)${b.temperatureC != null ? `, ${b.temperatureC} C` : ""}`);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.referral_receive", entityType: "ReferralOrder", entityId: id, meta: { receivingOrderId: created.order.id, senderSpecimens: rs.map((s) => s.fromGlobalId) } }, tx);
    });
    for (const sp of await this.prisma.specimen.findMany({ where: { orderId: created.order.id } })) {
      await this.specimens.transition(u, sp.id, "collect", { scannedBarcode: sp.barcode, note: `referred specimen(s) ${rs.map((s) => s.fromGlobalId).join(", ")} from ${senderName}` });
      await this.specimens.transition(u, sp.id, "receive", { scannedBarcode: sp.barcode, temperatureC: b.temperatureC });
    }
    return this.view(u.orgId, id);
  }

  async fail(u: AuthUser, id: string, reason: string) {
    if (!reason.trim()) throw new BadRequestException({ code: "REASON_REQUIRED" });
    const { r, to } = await this.step(u, id, "FAIL");
    await this.prisma.$transaction(async (tx) => {
      await tx.referralOrder.update({ where: { id }, data: { status: to, failReason: reason, closedAt: new Date() } });
      await tx.orderItem.updateMany({ where: { id: { in: (r.lines as unknown as Line[]).map((l) => l.fromOrderItemId) }, status: "IN_PROGRESS" }, data: { status: "PENDING" } });
      await this.ev(tx, id, u.orgId, u.staffId, "FAILED", reason);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.referral_failed", entityType: "ReferralOrder", entityId: id }, tx);
    });
    return this.view(u.orgId, id);
  }

  /** After a failed referral the SENDER rejects its specimen through the existing sample-rejection flow, which raises the normal recollection request and notice. */
  async recollect(u: AuthUser, id: string) {
    const r = await this.prisma.referralOrder.findFirst({ where: { id, fromOrgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "REFERRAL_NOT_FOUND" });
    if (r.status !== "FAILED") throw new ConflictException({ code: "REFERRAL_NOT_FAILED", status: r.status });
    const bad = await this.prisma.referralSpecimen.findMany({ where: { referralId: id, condition: "UNSUITABLE" } });
    const out: string[] = [];
    for (const s of bad) {
      const sp = await this.prisma.specimen.findUnique({ where: { id: s.fromSpecimenId } });
      if (!sp || sp.status === "REJECTED") continue;
      await this.specimens.reject(u, sp.id, "OTHER", `referral ${r.number}: ${s.rejectReason ?? r.failReason ?? "unsuitable at the performing laboratory"}`);
      out.push(sp.id);
    }
    await this.ev(this.prisma, id, u.orgId, u.staffId, "RECOLLECTION_REQUESTED", `${out.length} specimen(s)`);
    return { rejectedSpecimens: out };
  }

  // ------------------------------------------------------------------ views
  /** E19: the performing laboratory sends results home again (after the patient's consent was granted, or after a failed return). Idempotent: a referral already RETURNED is left alone. */
  async retryReturn(u: AuthUser, id: string) {
    const r = await this.prisma.referralOrder.findFirst({ where: { id, toOrgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "REFERRAL_NOT_FOUND" });
    if (r.status === "RETURNED") return { returned: true, replayed: true };
    if (r.status !== "RECEIVED") throw new ConflictException({ code: "REFERRAL_NOT_AWAITING_RESULTS", status: r.status });
    const order = r.receivingOrderId ? await this.prisma.labOrder.findFirst({ where: { id: r.receivingOrderId, orgId: u.orgId } }) : null;
    const rv = order ? await this.prisma.reportVersion.findFirst({ where: { orgId: u.orgId, orderId: order.id, releases: { some: {} } }, orderBy: { version: "desc" } }) : null;
    if (!rv) throw new ConflictException({ code: "NO_RELEASED_REPORT", message: "the receiving order has no released report to return yet" });
    const out = await returnReferralResults(this.prisma, { id: rv.id, orgId: u.orgId, orderId: rv.orderId, version: rv.version, signedAt: rv.signedAt }, this.returnGate());
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.return_retry", entityType: "ReferralOrder", entityId: id, meta: { held: Boolean(out && out.held) } });
    const now = await this.prisma.referralOrder.findUniqueOrThrow({ where: { id } });
    return { returned: now.status === "RETURNED", held: Boolean(out && out.held) };
  }

  /** The consent gate for returning results, or undefined when the check is off (the original behaviour, untouched). */
  returnGate(): ReturnGate | undefined {
    const c = this.consent;
    if (!c?.enabled()) return undefined;
    return async (ref) => {
      const o = await this.prisma.labOrder.findFirst({ where: { id: ref.fromOrderId, orgId: ref.fromOrgId }, select: { patientId: true } });
      if (!o) return { allowed: false, reason: "sending order not found" };
      return c.gate(ref.fromOrgId, o.patientId, ref.toOrgId, "results");
    };
  }

  async view(me: string, id: string) {
    const r = await this.prisma.referralOrder.findFirst({ where: { id, OR: [{ fromOrgId: me }, { toOrgId: me, status: { not: "DRAFT" } }] }, include: { specimens: true, events: { orderBy: { at: "asc" } } } });
    if (!r) throw new NotFoundException({ code: "REFERRAL_NOT_FOUND" });
    const mine = r.fromOrgId === me ? "SENDER" : "PERFORMER";
    const lines = r.lines as unknown as Line[];
    return {
      id: r.id, number: r.number, role: mine, status: r.status, counterparty: await this.orgName(mine === "SENDER" ? r.toOrgId : r.fromOrgId), priority: r.priority, clinicalInfo: r.clinicalInfo,
      // each side sees its own codes; the sender's order ids never reach the performer
      lines: lines.map((l) => (mine === "SENDER" ? { testCode: l.senderTestCode, partnerTestCode: l.partnerTestCode, nameEn: l.nameEn, price: l.price } : { testCode: l.partnerTestCode, nameEn: l.nameEn, price: l.price })),
      patient: mine === "PERFORMER" ? r.patientSnapshot : undefined, specimens: r.specimens.map((s) => ({ globalId: s.fromGlobalId, type: s.specimenType, receivedAt: s.receivedAt, condition: s.condition, rejectReason: s.rejectReason })),
      sentAt: r.sentAt, acceptedAt: r.acceptedAt, receivedAt: r.receivedAt, returnedAt: r.returnedAt, rejectReason: r.rejectReason, failReason: r.failReason,
      receivingOrderId: mine === "PERFORMER" ? r.receivingOrderId : undefined, fromOrderId: mine === "SENDER" ? r.fromOrderId : undefined,
      timeline: r.events.map((e) => ({ type: e.type, at: e.at, by: e.orgId === me ? "us" : "partner", note: e.note })),
    };
  }
  async list(me: string, q: { direction?: string; status?: string }) {
    const rows = await this.prisma.referralOrder.findMany({ where: { ...(q.direction === "out" ? { fromOrgId: me } : q.direction === "in" ? { toOrgId: me, status: { not: "DRAFT" } } : { OR: [{ fromOrgId: me }, { toOrgId: me, status: { not: "DRAFT" } }] }), ...(q.status ? { status: q.status as never } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
    return Promise.all(rows.map((r) => this.view(me, r.id)));
  }
  async results(me: string, id: string) {
    const r = await this.prisma.referralOrder.findFirst({ where: { id, fromOrgId: me } });
    if (!r) throw new NotFoundException({ code: "REFERRAL_NOT_FOUND" });
    const rr = await this.prisma.receivedResult.findUnique({ where: { referralId: id } });
    if (!rr) throw new NotFoundException({ code: "RESULTS_NOT_RETURNED_YET", status: r.status });
    return { referralId: id, readOnly: true, performingLab: { name: rr.performingLabName, branch: rr.performingBranch }, reportVerifyRef: rr.reportVerifyRef, reportVersion: rr.reportVersion, releasedAt: rr.releasedAt, items: rr.items, note: "Results as reported by the performing laboratory. They cannot be edited here." };
  }

  // ------------------------------------------------------- invoices, payments
  private invView(i: { id: string; number: string; referralId: string; issuerOrgId: string; payerOrgId: string; currency: string; total: unknown; paidTotal: unknown; creditedTotal: unknown; status: string; issuedAt: Date; lines: unknown }, me: string) {
    return { id: i.id, number: i.number, referralId: i.referralId, role: i.issuerOrgId === me ? "ISSUER" : "PAYER", currency: i.currency, total: D(i.total as never), paidTotal: D(i.paidTotal as never), creditedTotal: D(i.creditedTotal as never), outstanding: outstanding(D(i.total as never), D(i.paidTotal as never), D(i.creditedTotal as never)), status: i.status, issuedAt: i.issuedAt, lines: i.lines };
  }
  async invoices(me: string, role?: string) {
    const rows = await this.prisma.networkInvoice.findMany({ where: role === "issued" ? { issuerOrgId: me } : role === "payable" ? { payerOrgId: me } : { OR: [{ issuerOrgId: me }, { payerOrgId: me }] }, orderBy: { issuedAt: "desc" }, take: 200 });
    return rows.map((i) => this.invView(i, me));
  }
  private async inv(me: string, id: string) { const i = await this.prisma.networkInvoice.findFirst({ where: { id, OR: [{ issuerOrgId: me }, { payerOrgId: me }] } }); if (!i) throw new NotFoundException({ code: "NETWORK_INVOICE_NOT_FOUND" }); return i; }
  private async recompute(tx: Db, id: string) {
    const i = await tx.networkInvoice.findUniqueOrThrow({ where: { id } });
    const paid = (await tx.networkPayment.findMany({ where: { invoiceId: id, confirmedAt: { not: null } } })).reduce((a, p) => a + D(p.amount), 0);
    const open = await tx.networkDispute.count({ where: { invoiceId: id, status: "OPEN" } });
    await tx.networkInvoice.update({ where: { id }, data: { paidTotal: round2(paid), status: invoiceStatus(D(i.total), round2(paid), D(i.creditedTotal), open, i.status === "VOID") } });
  }
  /** The payer reports a payment it made (bank transfer reference); it counts only when the issuer confirms it. */
  async reportPayment(u: AuthUser, id: string, b: { amount: number; method: string; reference: string }) {
    const i = await this.inv(u.orgId, id);
    if (i.payerOrgId !== u.orgId) throw new ForbiddenException({ code: "ONLY_THE_PAYER_REPORTS_PAYMENTS" });
    if (i.status === "VOID" || i.status === "PAID") throw new ConflictException({ code: "INVOICE_NOT_PAYABLE", status: i.status });
    const open = outstanding(D(i.total), D(i.paidTotal), D(i.creditedTotal));
    const pending = (await this.prisma.networkPayment.findMany({ where: { invoiceId: id, confirmedAt: null } })).reduce((a, p) => a + D(p.amount), 0);
    if (round2(b.amount + pending) > open) throw new UnprocessableEntityException({ code: "OVERPAYMENT", outstanding: open });
    try {
      const p = await this.prisma.networkPayment.create({ data: { invoiceId: id, amount: b.amount, method: b.method, reference: b.reference, recordedBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.payment_reported", entityType: "NetworkInvoice", entityId: id, meta: { paymentId: p.id } });
      return { ...p, amount: D(p.amount) };
    } catch (e) { if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "PAYMENT_REFERENCE_REUSED" }); throw e; }
  }
  async confirmPayment(u: AuthUser, paymentId: string) {
    const p = await this.prisma.networkPayment.findUnique({ where: { id: paymentId }, include: { invoice: true } });
    if (!p || p.invoice.issuerOrgId !== u.orgId) throw new NotFoundException({ code: "PAYMENT_NOT_FOUND" });
    if (p.confirmedAt) throw new ConflictException({ code: "PAYMENT_ALREADY_CONFIRMED" });
    await this.prisma.$transaction(async (tx) => {
      await tx.networkPayment.update({ where: { id: paymentId }, data: { confirmedBy: u.staffId, confirmedAt: new Date() } });
      await this.recompute(tx, p.invoiceId);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.payment_confirmed", entityType: "NetworkInvoice", entityId: p.invoiceId, meta: { paymentId } }, tx);
    });
    return this.invView(await this.prisma.networkInvoice.findUniqueOrThrow({ where: { id: p.invoiceId } }), u.orgId);
  }
  async raiseDispute(u: AuthUser, id: string, b: { reasonCode: string; note: string; disputedAmount: number }) {
    const i = await this.inv(u.orgId, id);
    if (i.payerOrgId !== u.orgId) throw new ForbiddenException({ code: "ONLY_THE_PAYER_DISPUTES" });
    if (b.disputedAmount > D(i.total)) throw new UnprocessableEntityException({ code: "DISPUTE_EXCEEDS_INVOICE" });
    const d = await this.prisma.$transaction(async (tx) => {
      const x = await tx.networkDispute.create({ data: { invoiceId: id, raisedByOrgId: u.orgId, reasonCode: b.reasonCode, note: b.note, disputedAmount: b.disputedAmount } });
      await this.recompute(tx, id);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "network.dispute_raised", entityType: "NetworkInvoice", entityId: id, meta: { disputeId: x.id, reasonCode: b.reasonCode } }, tx);
      return x;
    });
    return { ...d, disputedAmount: D(d.disputedAmount) };
  }
  /** The issuer resolves: CREDIT reduces what is owed by a credit note amount (never more than outstanding); REJECT keeps the invoice. The payer can withdraw. */
  async resolveDispute(u: AuthUser, id: string, b: { action: "CREDIT" | "REJECT" | "WITHDRAW"; creditAmount?: number; resolution: string }) {
    const d = await this.prisma.networkDispute.findUnique({ where: { id }, include: { invoice: true } });
    if (!d || (d.invoice.issuerOrgId !== u.orgId && d.invoice.payerOrgId !== u.orgId)) throw new NotFoundException({ code: "DISPUTE_NOT_FOUND" });
    if (d.status !== "OPEN") throw new ConflictException({ code: "DISPUTE_NOT_OPEN", status: d.status });
    if (b.action === "WITHDRAW" && d.invoice.payerOrgId !== u.orgId) throw new ForbiddenException({ code: "ONLY_THE_PAYER_WITHDRAWS" });
    if (b.action !== "WITHDRAW" && d.invoice.issuerOrgId !== u.orgId) throw new ForbiddenException({ code: "ONLY_THE_ISSUER_RESOLVES" });
    let credit = 0;
    if (b.action === "CREDIT") {
      credit = b.creditAmount ?? 0;
      if (!(credit > 0) || credit > D(d.disputedAmount)) throw new UnprocessableEntityException({ code: "CREDIT_INVALID", message: "credit must be positive and not above the disputed amount" });
      if (credit > outstanding(D(d.invoice.total), D(d.invoice.paidTotal), D(d.invoice.creditedTotal))) throw new UnprocessableEntityException({ code: "CREDIT_EXCEEDS_OUTSTANDING" });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.networkDispute.update({ where: { id }, data: { status: b.action === "WITHDRAW" ? "WITHDRAWN" : "RESOLVED", creditAmount: credit || null, resolution: b.resolution, resolvedBy: u.staffId, resolvedAt: new Date() } });
      if (credit) await tx.networkInvoice.update({ where: { id: d.invoiceId }, data: { creditedTotal: { increment: credit } } });
      await this.recompute(tx, d.invoiceId);
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: `network.dispute_${b.action.toLowerCase()}`, entityType: "NetworkInvoice", entityId: d.invoiceId, meta: { disputeId: id, credit } }, tx);
    });
    return this.invView(await this.prisma.networkInvoice.findUniqueOrThrow({ where: { id: d.invoiceId } }), u.orgId);
  }
  async disputes(me: string) { return (await this.prisma.networkDispute.findMany({ where: { invoice: { OR: [{ issuerOrgId: me }, { payerOrgId: me }] } }, orderBy: { createdAt: "desc" }, take: 200 })).map((d) => ({ ...d, disputedAmount: D(d.disputedAmount), creditAmount: d.creditAmount == null ? null : D(d.creditAmount) })); }

  /** Inter-laboratory settlement statement for a partner and period: what we invoiced them, what they owe us, and what we owe them, from confirmed money only. */
  async settlement(u: AuthUser, partnerId: string, q: { from?: string; to?: string }) {
    const { partnerOrgId } = await this.partnership(u.orgId, partnerId);
    const range = { gte: q.from ? new Date(q.from) : new Date(0), lt: q.to ? new Date(q.to) : new Date(Date.now() + DAY) };
    const rows = await this.prisma.networkInvoice.findMany({ where: { issuedAt: range, OR: [{ issuerOrgId: u.orgId, payerOrgId: partnerOrgId }, { issuerOrgId: partnerOrgId, payerOrgId: u.orgId }] }, orderBy: { issuedAt: "asc" } });
    const side = (xs: typeof rows) => ({ invoices: xs.length, invoiced: round2(xs.reduce((a, i) => a + D(i.total), 0)), confirmedPaid: round2(xs.reduce((a, i) => a + D(i.paidTotal), 0)), credited: round2(xs.reduce((a, i) => a + D(i.creditedTotal), 0)), outstanding: round2(xs.reduce((a, i) => a + outstanding(D(i.total), D(i.paidTotal), D(i.creditedTotal)), 0)), disputed: xs.filter((i) => i.status === "DISPUTED").length });
    const receivable = side(rows.filter((i) => i.issuerOrgId === u.orgId)), payable = side(rows.filter((i) => i.payerOrgId === u.orgId));
    return { partnerName: await this.orgName(partnerOrgId), period: { from: range.gte, to: range.lt }, weAreOwed: receivable, weOwe: payable, net: round2(receivable.outstanding - payable.outstanding), note: "Confirmed payments and credit notes only. No Kiorly marketplace commission applies to laboratory-to-laboratory referrals.", lines: rows.map((i) => this.invView(i, u.orgId)) };
  }
}

/**
 * Called after a report of a receiving order is released (ReportsService). Sends the structured results back to the sending laboratory with performing-lab attribution,
 * marks the referral RETURNED and issues the B2B invoice to the sender. Never throws into the release: a failure is audited and can be repeated.
 */
export type ReturnGate = (ref: { fromOrgId: string; toOrgId: string; fromOrderId: string }) => Promise<{ allowed: boolean; reason: string }>;
export async function returnReferralResults(prisma: PrismaService, rv: { id: string; orgId: string; orderId: string; version: number; signedAt: Date }, gate?: ReturnGate): Promise<{ held: boolean } | void> {
  try {
    const order = await prisma.labOrder.findFirst({ where: { id: rv.orderId, orgId: rv.orgId, referralId: { not: null } } });
    if (!order?.referralId) return;
    const ref = await prisma.referralOrder.findUnique({ where: { id: order.referralId } });
    if (!ref || ref.status !== "RECEIVED" || ref.toOrgId !== rv.orgId) return;
    if (gate) { // E19: the patient's consent to share RESULTS with this partner; without it the results stay here and the hold is recorded
      const d = await gate(ref);
      if (!d.allowed) {
        await prisma.auditLog.create({ data: { orgId: ref.toOrgId, action: "network.return_held_no_consent", entityType: "ReferralOrder", entityId: ref.id, meta: { reason: d.reason, reportVersion: rv.version } } });
        await prisma.referralEvent.create({ data: { referralId: ref.id, orgId: ref.toOrgId, type: "RESULTS_HELD", note: "no active patient consent to return results" } });
        return { held: true };
      }
    }
    const [rows, tenant, lab, ver] = await Promise.all([
      prisma.result.findMany({ where: { orgId: rv.orgId, releasedReportVersionId: rv.id, status: "RELEASED" }, include: { analyte: true, orderItem: { include: { test: true } }, instrument: true }, orderBy: { enteredAt: "asc" } }),
      prisma.tenant.findUniqueOrThrow({ where: { id: rv.orgId }, select: { name: true } }), prisma.lab.findUniqueOrThrow({ where: { id: order.labId } }), prisma.reportVerification.findUnique({ where: { reportVersionId: rv.id }, select: { ref: true } }),
    ]);
    const lines = ref.lines as unknown as Line[];
    const items = rows.map((r) => ({ testCode: r.orderItem.test.code, senderTestCode: lines.find((l) => l.partnerTestCode === r.orderItem.test.code)?.senderTestCode ?? null, analyteName: r.analyte.nameEn, loincNum: r.analyte.loincCode ?? r.orderItem.test.loincCode ?? null, valueType: r.valueNumeric != null ? "NUMERIC" : "TEXT", value: r.valueNumeric != null ? Number(D(r.valueNumeric).toString()) : r.valueText, unit: r.unit, refLow: r.refLow == null ? null : Number(D(r.refLow).toString()), refHigh: r.refHigh == null ? null : Number(D(r.refHigh).toString()), flag: r.flag, method: r.instrument ? (r.instrument.model ?? r.instrument.name) : null }));
    await prisma.$transaction(async (tx) => {
      await tx.receivedResult.create({ data: { referralId: ref.id, orgId: ref.fromOrgId, performingOrgId: ref.toOrgId, performingLabName: tenant.name, performingBranch: lab.name, reportVerifyRef: ver?.ref ?? null, reportVersion: rv.version, items: items as unknown as Prisma.InputJsonValue, releasedAt: new Date() } });
      await tx.referralOrder.update({ where: { id: ref.id }, data: { status: "RETURNED", returnedAt: new Date(), closedAt: new Date() } });
      const total = round2(lines.reduce((a, l) => a + l.price, 0));
      await tx.networkInvoice.create({ data: { number: `NINV-${ref.number}`, referralId: ref.id, issuerOrgId: ref.toOrgId, payerOrgId: ref.fromOrgId, currency: "EGP", total, lines: lines.map((l) => ({ testCode: l.partnerTestCode, nameEn: l.nameEn, price: l.price })) as unknown as Prisma.InputJsonValue } });
      await tx.referralEvent.create({ data: { referralId: ref.id, orgId: ref.toOrgId, type: "RESULTS_RETURNED", note: `report version ${rv.version}` } });
      await tx.auditLog.create({ data: { orgId: ref.toOrgId, action: "network.results_returned", entityType: "ReferralOrder", entityId: ref.id, meta: { reportVersion: rv.version, items: items.length } } });
      await tx.auditLog.create({ data: { orgId: ref.fromOrgId, action: "network.results_received", entityType: "ReferralOrder", entityId: ref.id, meta: { performingOrgId: ref.toOrgId } } });
    });
  } catch (e) {
    await prisma.auditLog.create({ data: { orgId: rv.orgId, action: "network.return_failed", entityType: "ReportVersion", entityId: rv.id, meta: { error: String((e as Error).message).slice(0, 200) } } }).catch(() => undefined);
  }
}
