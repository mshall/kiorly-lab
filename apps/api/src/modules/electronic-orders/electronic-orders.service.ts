import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit, ServiceUnavailableException, UnprocessableEntityException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { validateEvent } from "@kiorly/contracts";
import type { Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { SIGNATORY_ROLES, signatoryLicenceExpired } from "../../auth/rbac";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { InboundInboxService } from "../../inbound/inbound-inbox.service";
import { OutboxService } from "../../outbox/outbox.service";
import { eventSource } from "../../common/order-source";
import { OrderEditService } from "../reception/order-edit.service";
import { OrdersService } from "../orders/orders.service";
import { DUPLICATE_WINDOW_MS, diffTests, rootOf, sameTestSet, testKey, trustLabel, verifyIssued, type OrderTest } from "./electronic-orders.logic";
import type { Locale } from "../../common/locale";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
type Env = { eventId: string; type: string; data: any };
/** Inbox consumer name of this intake (E46). */
export const INBOX_CONSUMER = "lab.electronic_orders";

/**
 * Lab-side intake of electronic lab orders (contracts 1.17.0), ADR-088. Received over the signed integration API. The order is stored immutably per version; it is
 * NOT a booking and starts nothing chargeable by itself: a person at the lab accepts it for a patient who presents, with two identifiers, and only the ordered tests are created.
 */
@Injectable()
export class ElectronicOrdersService implements OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(OrderEditService) private readonly edit: OrderEditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(InboundInboxService) private readonly inbox: InboundInboxService,
  ) {}

  // ------------------------------------------------------------------ intake
  /** Contract checks shared by both intake paths. Bad events are a permanent 400 for the sender; they are never queued for retry. */
  private checkEnvelope(env: Env) {
    if (!["LabOrderIssued", "LabOrderCancelled", "LabOrderSuperseded"].includes(env.type)) throw new BadRequestException({ code: "UNSUPPORTED_EVENT", type: env.type });
    const v = validateEvent(env.type as never, env);
    if (!v.valid) throw new BadRequestException({ code: "EVENT_CONTRACT_VIOLATION", errors: v.errors });
  }

  async receive(orgId: string, clientRef: string, env: Env) {
    this.checkEnvelope(env);
    if (await this.prisma.electronicOrderEvent.findUnique({ where: { orgId_eventId: { orgId, eventId: env.eventId } } })) return { duplicate: true as const, eventId: env.eventId };
    return this.prisma.$transaction((tx) => this.apply(tx, orgId, clientRef, env));
  }

  /**
   * E46: the same intake, consumed through the inbound inbox (flag LAB_INBOX_ELECTRONIC_ORDERS=on). A transient failure (database, timeout) is stored,
   * answered 503 so the sender's outbox retries with the same event id, backed off, and dead-lettered after the retry budget; a permanent answer
   * (409 DIGEST_CONFLICT, 400) is returned exactly as before and nothing is queued.
   */
  async receiveViaInbox(orgId: string, clientRef: string, env: Env) {
    this.checkEnvelope(env);
    if (await this.prisma.electronicOrderEvent.findUnique({ where: { orgId_eventId: { orgId, eventId: env.eventId } } })) return { duplicate: true as const, eventId: env.eventId };
    const r = await this.inbox.deliver({ orgId, consumer: INBOX_CONSUMER, eventId: env.eventId, eventType: env.type, payload: { clientRef, envelope: env } }, (tx, row) => this.handleInbox(tx, row));
    if (r.outcome === "APPLIED") return r.result;
    if (r.outcome === "DUPLICATE_IGNORED") return { duplicate: true as const, eventId: env.eventId };
    if (r.outcome === "DEAD_LETTERED") return { duplicate: false as const, deadLettered: true as const, code: "INBOX_DEAD_LETTERED", eventId: env.eventId };
    throw new ServiceUnavailableException({ code: "INBOX_RETRY_SCHEDULED", eventId: env.eventId, attempts: r.attempts, retryNotBefore: r.nextAttemptAt?.toISOString() });
  }

  private handleInbox(tx: Prisma.TransactionClient, row: { orgId: string; payload: unknown }) {
    const p = row.payload as { clientRef: string; envelope: Env };
    return this.apply(tx, row.orgId, p.clientRef, p.envelope);
  }

  onModuleInit() { this.inbox.register(INBOX_CONSUMER, (tx, row) => this.handleInbox(tx, row)); }

  private async apply(tx: Prisma.TransactionClient, orgId: string, clientRef: string, env: Env) {
    const d = env.data;
    const root = rootOf(d.labOrderId);
    try { await tx.electronicOrderEvent.create({ data: { orgId, eventId: env.eventId, type: env.type, labOrderId: d.labOrderId, rootOrderId: root, version: d.version, payload: d as Prisma.InputJsonValue } }); }
    catch (e) { if ((e as { code?: string }).code === "P2002") return { duplicate: true as const, eventId: env.eventId }; throw e; }
    if (env.type === "LabOrderIssued") return this.issued(tx, orgId, clientRef, d, root);
    if (env.type === "LabOrderCancelled") return this.cancelled(tx, orgId, d, root);
    return this.superseded(tx, orgId, d, root);
  }

  private async issued(tx: Prisma.TransactionClient, orgId: string, clientRef: string, d: any, root: string) {
    const existing = await tx.electronicLabOrder.findUnique({ where: { orgId_labOrderId: { orgId, labOrderId: d.labOrderId } } });
    if (existing) {
      if ((existing.digestSha256 ?? "") !== (d.digestSha256 ?? "")) throw new ConflictException({ code: "DIGEST_CONFLICT", message: "an order version is immutable: this version was already received with different content" });
      return { duplicate: true as const, id: existing.id, status: existing.status };
    }
    const verdict = verifyIssued(d);
    const tests: OrderTest[] = d.tests;
    // events that arrived before the order itself (out-of-order delivery)
    const prior = await tx.electronicOrderEvent.findMany({ where: { orgId, rootOrderId: root, NOT: { type: "LabOrderIssued" } } });
    let status: "AVAILABLE" | "REJECTED" | "CANCELLED" | "SUPERSEDED" | "EXPIRED" = "AVAILABLE";
    let supersededBy: number | null = null, cancelReason: string | null = null;
    if (!verdict.ok) status = "REJECTED";
    else if (d.validUntil && Date.parse(d.validUntil) < Date.now()) status = "EXPIRED";
    for (const e of prior) {
      const p = e.payload as any;
      if (e.type === "LabOrderCancelled" && p.version >= d.version && status === "AVAILABLE") { status = "CANCELLED"; cancelReason = p.reasonCode ?? null; }
      if (e.type === "LabOrderSuperseded" && p.version === d.version && status === "AVAILABLE") { status = "SUPERSEDED"; supersededBy = p.supersededByVersion; }
    }
    const newerExists = await tx.electronicLabOrder.findFirst({ where: { orgId, rootOrderId: root, version: { gt: d.version }, status: { notIn: ["REJECTED"] } } });
    if (newerExists && status === "AVAILABLE") { status = "SUPERSEDED"; supersededBy = newerExists.version; }
    // duplicate detection: another order of the same patient with the same tests inside the window
    let dupId: string | null = null;
    if (status === "AVAILABLE") {
      const recent = await tx.electronicLabOrder.findMany({ where: { orgId, patientRef: d.patientRef, rootOrderId: { not: root }, status: { in: ["AVAILABLE", "ACCEPTED"] }, issuedAt: { gte: new Date(Date.parse(d.issuedAt) - DUPLICATE_WINDOW_MS) } } });
      dupId = recent.find((r) => sameTestSet(r.tests as unknown as OrderTest[], tests))?.id ?? null;
    }
    const row = await tx.electronicLabOrder.create({
      data: {
        orgId, labOrderId: d.labOrderId, version: d.version, rootOrderId: root, issuerKind: d.issuerKind, clinicId: d.clinicId, encounterId: d.encounterId, patientRef: d.patientRef, priority: d.priority, collectionType: d.collectionType,
        tests: tests as unknown as Prisma.InputJsonValue, clinicalInfo: d.clinicalInfo, validUntil: d.validUntil ? new Date(d.validUntil) : null, issuedAt: new Date(d.issuedAt), digestSha256: d.digestSha256, trustLevel: d.trustLevel,
        prescriber: d.prescriber as Prisma.InputJsonValue, consentTokenHash: sha(d.consentToken), status, rejectReason: verdict.ok ? null : verdict.reason, supersededByVersion: supersededBy, cancelReasonCode: cancelReason,
        cancelledAt: status === "CANCELLED" ? new Date() : null, possibleDuplicateOfId: dupId, receivedBy: clientRef,
      },
    });
    if (status === "AVAILABLE" && d.version > 1) await this.supersedeOlder(tx, orgId, root, d.version);
    await this.audit.record({ orgId, actorId: null, action: `electronic_order.${status === "REJECTED" ? "rejected" : "received"}`, entityType: "ElectronicLabOrder", entityId: row.id, meta: { version: d.version, status, reason: row.rejectReason, issuerKind: d.issuerKind, duplicate: Boolean(dupId) } }, tx);
    return { duplicate: false as const, id: row.id, status: row.status, rejectReason: row.rejectReason, possibleDuplicate: Boolean(dupId) };
  }

  private async supersedeOlder(tx: Prisma.TransactionClient, orgId: string, root: string, newVersion: number) {
    const older = await tx.electronicLabOrder.findMany({ where: { orgId, rootOrderId: root, version: { lt: newVersion }, status: { in: ["AVAILABLE", "ACCEPTED"] } } });
    for (const o of older) {
      await tx.electronicLabOrder.update({ where: { id: o.id }, data: { status: "SUPERSEDED", supersededByVersion: newVersion } });
      await this.audit.record({ orgId, actorId: null, action: "electronic_order.superseded", entityType: "ElectronicLabOrder", entityId: o.id, meta: { by: newVersion, linkedOrder: o.linkedLabOrderId } }, tx);
    }
  }

  private async superseded(tx: Prisma.TransactionClient, orgId: string, d: any, root: string) {
    const o = await tx.electronicLabOrder.findUnique({ where: { orgId_labOrderId: { orgId, labOrderId: d.labOrderId } } });
    if (!o) return { duplicate: false as const, stored: "EVENT_ONLY" as const };
    if (["AVAILABLE", "ACCEPTED"].includes(o.status)) {
      await tx.electronicLabOrder.update({ where: { id: o.id }, data: { status: "SUPERSEDED", supersededByVersion: d.supersededByVersion } });
      await this.audit.record({ orgId, actorId: null, action: "electronic_order.superseded", entityType: "ElectronicLabOrder", entityId: o.id, meta: { by: d.supersededByVersion, linkedOrder: o.linkedLabOrderId, root } }, tx);
    }
    return { duplicate: false as const, id: o.id, status: "SUPERSEDED" as const };
  }

  /** Cancel: an AVAILABLE order is simply closed. An ACCEPTED one stops what has not started; started work and released results are never touched (correction workflow). */
  private async cancelled(tx: Prisma.TransactionClient, orgId: string, d: any, root: string) {
    const rows = await tx.electronicLabOrder.findMany({ where: { orgId, rootOrderId: root, version: { lte: d.version }, status: { in: ["AVAILABLE", "ACCEPTED"] } } });
    const res: { id: string; linked?: { cancelledItems: number; keptStarted: number } }[] = [];
    for (const o of rows) {
      await tx.electronicLabOrder.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReasonCode: d.reasonCode ?? null } });
      let linked: { cancelledItems: number; keptStarted: number } | undefined;
      if (o.linkedLabOrderId) {
        const items = await tx.orderItem.findMany({ where: { orderId: o.linkedLabOrderId, status: { not: "CANCELLED" } }, include: { _count: { select: { results: true } } } });
        const stop = items.filter((i) => i.status === "PENDING" && i._count.results === 0);
        if (stop.length) await tx.orderItem.updateMany({ where: { id: { in: stop.map((i) => i.id) } }, data: { status: "CANCELLED" } });
        linked = { cancelledItems: stop.length, keptStarted: items.length - stop.length };
        await tx.auditLog.create({ data: { orgId, action: "electronic_order.cancel_applied", entityType: "LabOrder", entityId: o.linkedLabOrderId, meta: { electronicOrderId: o.id, ...linked, reasonCode: d.reasonCode ?? null } } });
      }
      res.push({ id: o.id, linked });
      await this.audit.record({ orgId, actorId: null, action: "electronic_order.cancelled", entityType: "ElectronicLabOrder", entityId: o.id, meta: { reasonCode: d.reasonCode ?? null } }, tx);
    }
    return { duplicate: false as const, cancelled: res };
  }

  // ------------------------------------------------------------------ order creation from an electronic order (contracts 1.18.0 `electronicOrder`)
  /**
   * Fail-closed check of an inbound order that names an electronic order. The order must already have been received through the signed intake, its digest must equal the
   * one the issuer signed, it must be the version named, not expired, cancelled, superseded or rejected, and no other lab order may already use it. Any doubt refuses the order
   * (nothing is created, nothing chargeable starts). Returns the stored order and the tests it actually orders.
   */
  async verifyForIntake(orgId: string, ref: { labOrderId: string; version: number; digestSha256: string }, now = new Date()) {
    const o = await this.prisma.electronicLabOrder.findUnique({ where: { orgId_labOrderId: { orgId, labOrderId: ref.labOrderId } } });
    if (!o) throw new UnprocessableEntityException({ code: "ELECTRONIC_ORDER_NOT_RECEIVED", message: "the electronic order was not received from its issuer: the lab cannot verify it" });
    if (o.version !== ref.version) throw new ConflictException({ code: "ELECTRONIC_ORDER_VERSION_MISMATCH" });
    if (!o.digestSha256 || o.digestSha256 !== ref.digestSha256) throw new ConflictException({ code: "ELECTRONIC_ORDER_DIGEST_MISMATCH", message: "the order content differs from what the issuer signed" });
    if (o.status === "REJECTED") throw new UnprocessableEntityException({ code: "ELECTRONIC_ORDER_REJECTED", reason: o.rejectReason });
    if (o.status === "CANCELLED") throw new ConflictException({ code: "ELECTRONIC_ORDER_CANCELLED" });
    if (o.status === "SUPERSEDED") throw new ConflictException({ code: "ELECTRONIC_ORDER_SUPERSEDED", supersededByVersion: o.supersededByVersion });
    if (o.status === "ACCEPTED" || o.status === "FULFILLED" || o.linkedLabOrderId) throw new ConflictException({ code: "ELECTRONIC_ORDER_ALREADY_USED", status: o.status });
    if (o.status === "EXPIRED" || (o.validUntil && o.validUntil < now)) throw new ConflictException({ code: "ELECTRONIC_ORDER_EXPIRED" });
    return o;
  }

  /** Maps the order's tests to this lab's catalogue; every ordered test must map (a test the lab does not offer refuses the order, it is never dropped silently). */
  async orderedTestCodes(orgId: string, o: { tests: unknown }): Promise<string[]> {
    const defs = await this.prisma.testDefinition.findMany({ where: { orgId, active: true, archivedAt: null } });
    const codes: string[] = [], unmatched: string[] = [];
    for (const t of o.tests as unknown as OrderTest[]) {
      const hit = defs.find((x) => (t.code && x.code === t.code.toUpperCase()) || (t.loincNum && x.loincCode === t.loincNum));
      if (hit) codes.push(hit.code); else unmatched.push(testKey(t));
    }
    if (unmatched.length) throw new UnprocessableEntityException({ code: "ORDERED_TESTS_NOT_IN_CATALOGUE", unmatched });
    return [...new Set(codes)];
  }

  /** After the lab order exists: link both ways, record it, and mark the electronic order accepted. Done in the caller's transaction. */
  async linkAccepted(tx: Prisma.TransactionClient, orgId: string, electronicId: string, labOrderId: string, via: string) {
    const eo = await tx.electronicLabOrder.update({ where: { id: electronicId }, data: { status: "ACCEPTED", linkedLabOrderId: labOrderId } });
    // G-P0-01: the issuing clinic's integration client (receivedBy `KIORLY_CLINIC:<clientId>`) becomes the order's ordering client unless the order already names one
    const issuerClientId = /^KIORLY_CLINIC:(.+)$/.exec(eo.receivedBy)?.[1];
    const current = await tx.labOrder.findUniqueOrThrow({ where: { id: labOrderId }, select: { sourceClientId: true } });
    const lo = await tx.labOrder.update({ where: { id: labOrderId }, data: { electronicOrderId: electronicId, ...(!current.sourceClientId && issuerClientId ? { sourceClientId: issuerClientId } : {}) } });
    // the issuer learns the lab's order id at once (it resolves later results through it); the same event id as the normal status change of that status, so it is sent once
    const source = lo.source === "ELECTRONIC_LAB_ORDER" ? { source: eo.issuerKind === "KIORLY_CLINIC" ? ("KIORLY_CLINIC" as const) : ("KIORLY_BOOKING" as const) } : eventSource(lo.source);
    if (lo.status !== "DRAFT") await this.outbox.enqueue({ orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", aggregateId: lo.id, data: { orderId: lo.id, orderNumber: lo.orderNumber, ...source, sourceRef: lo.sourceRef, labOrderId: eo.labOrderId, previousStatus: "DRAFT", nextStatus: lo.status }, eventId: `evt_ordst_${lo.id}_${lo.status}` }, tx);
    await this.audit.record({ orgId, actorId: null, action: "electronic_order.accepted", entityType: "ElectronicLabOrder", entityId: electronicId, meta: { labOrderId, via } }, tx);
  }

  // ------------------------------------------------------------------ staff
  private expire<T extends { status: string; validUntil: Date | null }>(o: T): T { return o.status === "AVAILABLE" && o.validUntil && o.validUntil < new Date() ? { ...o, status: "EXPIRED" } : o; }
  private view(o: any) {
    const e = this.expire(o);
    return { id: e.id, labOrderId: e.labOrderId, version: e.version, rootOrderId: e.rootOrderId, status: e.status, issuerKind: e.issuerKind, clinicId: e.clinicId, patientRef: e.patientRef, priority: e.priority, collectionType: e.collectionType, tests: e.tests, clinicalInfo: e.clinicalInfo, validUntil: e.validUntil, issuedAt: e.issuedAt, trustLevel: e.trustLevel, trustLabel: trustLabel(e.trustLevel), prescriber: e.prescriber ? { name: (e.prescriber as any).name, licenceNo: (e.prescriber as any).licenceNo, licenceVerifiedByIssuer: (e.prescriber as any).licenceVerified === true, specialty: (e.prescriber as any).specialty } : null, rejectReason: e.rejectReason, supersededByVersion: e.supersededByVersion, possibleDuplicateOfId: e.possibleDuplicateOfId, linkedLabOrderId: e.linkedLabOrderId, receivedAt: e.receivedAt, source: "ELECTRONIC_LAB_ORDER" };
  }
  async list(orgId: string, q: { status?: string; patientRef?: string }) {
    const rows = await this.prisma.electronicLabOrder.findMany({ where: { orgId, ...(q.status ? { status: q.status as never } : {}), ...(q.patientRef ? { patientRef: q.patientRef } : {}) }, orderBy: { receivedAt: "desc" }, take: 200 });
    return rows.map((r) => this.view(r));
  }
  async get(orgId: string, id: string) {
    const o = await this.prisma.electronicLabOrder.findFirst({ where: { id, orgId } });
    if (!o) throw new NotFoundException({ code: "ELECTRONIC_ORDER_NOT_FOUND" });
    const newer = o.status === "SUPERSEDED" && o.supersededByVersion ? await this.prisma.electronicLabOrder.findFirst({ where: { orgId, rootOrderId: o.rootOrderId, version: o.supersededByVersion } }) : null;
    return { ...this.view(o), amendment: newer ? { newVersionId: newer.id, newVersion: newer.version, ...diffTests(o.tests as unknown as OrderTest[], newer.tests as unknown as OrderTest[]) } : null };
  }

  /** Staff accept an AVAILABLE order for the patient at the desk. Identity (two identifiers) is verified by the normal order rules; only the ordered tests are created. */
  async accept(u: AuthUser, id: string, b: { patient: { fullName: string; dateOfBirth?: string; sex?: "M" | "F" | "OTHER" | "UNKNOWN"; phone?: string; preferredLocale?: Locale }; identifiersChecked: string[]; labId?: string; testMap?: Record<string, string>; confirmNotDuplicate?: boolean; consentChannels?: ("PRINTED" | "PATIENT_LINK_OTP" | "KIORLY_CLINIC_IMPORT" | "KIORLY_VAULT")[]; vaultConsentToken?: string }) {
    const o = await this.prisma.electronicLabOrder.findFirst({ where: { id, orgId: u.orgId } });
    if (!o) throw new NotFoundException({ code: "ELECTRONIC_ORDER_NOT_FOUND" });
    const eff = this.expire(o);
    if (eff.status !== "AVAILABLE") throw new ConflictException({ code: "ELECTRONIC_ORDER_NOT_AVAILABLE", status: eff.status });
    if (o.possibleDuplicateOfId && !b.confirmNotDuplicate) throw new ConflictException({ code: "POSSIBLE_DUPLICATE_ORDER", duplicateOf: o.possibleDuplicateOfId, message: "the same patient has another order with the same tests; confirm this is not a duplicate" });
    const tests = o.tests as unknown as OrderTest[];
    const defs = await this.prisma.testDefinition.findMany({ where: { orgId: u.orgId, active: true, archivedAt: null } });
    const codes: string[] = []; const unmatched: string[] = [];
    for (const t of tests) {
      const mapped = b.testMap?.[testKey(t)];
      const hit = defs.find((x) => (mapped ? x.code === mapped.toUpperCase() : (t.code && x.code === t.code.toUpperCase()) || (t.loincNum && x.loincCode === t.loincNum)));
      if (hit) codes.push(hit.code); else unmatched.push(testKey(t));
    }
    if (unmatched.length) throw new UnprocessableEntityException({ code: "ORDERED_TESTS_NOT_IN_CATALOGUE", unmatched, message: "map each unmatched test to one of this lab's tests (testMap) or decline the order" });
    const p = o.prescriber as any;
    const { order } = await this.orders.create(u, {
      labId: b.labId, source: "ELECTRONIC_LAB_ORDER", sourceRef: o.labOrderId, patient: { ...b.patient, externalId: o.patientRef }, testCodes: [...new Set(codes)], priority: o.priority as "ROUTINE",
      referringDoctorName: p?.name, referringDoctorRef: p?.licenceNo, clinicalInfo: o.clinicalInfo ?? undefined, identifiersChecked: b.identifiersChecked, consentChannels: b.consentChannels ?? ["PRINTED"], vaultConsentToken: b.vaultConsentToken,
      collectionType: o.collectionType === "HOME" ? undefined : "IN_LAB",
    });
    await this.prisma.$transaction(async (tx) => {
      await this.linkAccepted(tx, u.orgId, o.id, order.id, "DESK");
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "electronic_order.accepted_by_staff", entityType: "ElectronicLabOrder", entityId: o.id, meta: { labOrderId: order.id, tests: codes.length } }, tx);
    });
    return { orderId: order.id, orderNumber: order.orderNumber, electronicOrderId: o.id };
  }

  /**
   * Applies an amendment (newer version) to an accepted order: tests not yet started and no longer ordered are cancelled; added tests are created ONLY with an explicit
   * confirmation that the patient was told about the added charge, and need the same two-person reflex approval path. Started work is kept.
   */
  async applyAmendment(u: AuthUser, oldId: string) {
    const o = await this.prisma.electronicLabOrder.findFirst({ where: { id: oldId, orgId: u.orgId } });
    if (!o || o.status !== "SUPERSEDED" || !o.linkedLabOrderId || !o.supersededByVersion) throw new ConflictException({ code: "NO_AMENDMENT_TO_APPLY" });
    const nw = await this.prisma.electronicLabOrder.findFirst({ where: { orgId: u.orgId, rootOrderId: o.rootOrderId, version: o.supersededByVersion } });
    if (!nw || nw.status !== "AVAILABLE") throw new ConflictException({ code: "NEW_VERSION_NOT_AVAILABLE", status: nw?.status ?? "NONE" });
    const diff = diffTests(o.tests as unknown as OrderTest[], nw.tests as unknown as OrderTest[]);
    const defs = await this.prisma.testDefinition.findMany({ where: { orgId: u.orgId } });
    const items = await this.prisma.orderItem.findMany({ where: { orderId: o.linkedLabOrderId, status: { not: "CANCELLED" } }, include: { test: true, _count: { select: { results: true } } } });
    let removed = 0, kept = 0;
    for (const k of diff.removed) {
      const it = items.find((i) => i.test.code === k || i.test.loincCode === k);
      if (!it) continue;
      if (it.status === "PENDING" && it._count.results === 0) { await this.edit.removeTest(u, o.linkedLabOrderId, it.id, "amended by the issuer"); removed++; } else kept++;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.electronicLabOrder.update({ where: { id: nw.id }, data: { status: "ACCEPTED", linkedLabOrderId: o.linkedLabOrderId } });
      await tx.labOrder.update({ where: { id: o.linkedLabOrderId! }, data: { electronicOrderId: nw.id } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "electronic_order.amendment_applied", entityType: "ElectronicLabOrder", entityId: nw.id, meta: { removed, keptStarted: kept, addedNotCreated: diff.added.length } }, tx);
    });
    return { removed, keptBecauseStarted: kept, addedNeedAuthorisation: diff.added.filter((k) => defs.some((d) => d.code === k)), message: "added tests are never created automatically; each needs a reflex authorisation" };
  }

  // ------------------------------------------------------------------ reflex
  async requestReflex(u: AuthUser, orderId: string, b: { testCode: string; reason: string; patientInformedOfCharge: boolean }) {
    const o = await this.prisma.labOrder.findFirst({ where: { id: orderId, orgId: u.orgId } });
    if (!o) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    if (!b.patientInformedOfCharge) throw new BadRequestException({ code: "PATIENT_MUST_BE_INFORMED_OF_CHARGE" });
    if (b.reason.trim().length < 10) throw new BadRequestException({ code: "REASON_REQUIRED" });
    const r = await this.prisma.reflexAuthorisation.create({ data: { orgId: u.orgId, orderId, testCode: b.testCode.toUpperCase(), reason: b.reason.trim(), patientInformedOfCharge: true, requestedBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reflex.requested", entityType: "LabOrder", entityId: orderId, meta: { testCode: r.testCode, reflexId: r.id } });
    return r;
  }

  /** A different authorised signatory approves; the test is then added through the normal order edit with this authorisation attached. */
  async approveReflex(u: AuthUser, id: string) {
    if (!SIGNATORY_ROLES.includes(u.role) || !u.signatoryLicenceNo || signatoryLicenceExpired(u)) throw new ForbiddenException({ code: "NOT_AUTHORIZED_SIGNATORY" });
    const r = await this.prisma.reflexAuthorisation.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "REFLEX_NOT_FOUND" });
    if (r.status !== "PENDING") throw new ConflictException({ code: "REFLEX_NOT_PENDING", status: r.status });
    if (r.requestedBy === u.staffId) throw new ForbiddenException({ code: "SECOND_PERSON_REQUIRED" });
    await this.prisma.reflexAuthorisation.update({ where: { id }, data: { status: "APPROVED", decidedBy: u.staffId, decidedAt: new Date() } });
    await this.edit.addTests(u, r.orderId, [r.testCode], r.id);
    await this.prisma.reflexAuthorisation.update({ where: { id }, data: { status: "USED" } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "reflex.approved", entityType: "LabOrder", entityId: r.orderId, meta: { testCode: r.testCode, reflexId: id, requestedBy: r.requestedBy } });
    return this.prisma.reflexAuthorisation.findUniqueOrThrow({ where: { id } });
  }
  async rejectReflex(u: AuthUser, id: string) {
    const r = await this.prisma.reflexAuthorisation.findFirst({ where: { id, orgId: u.orgId } });
    if (!r) throw new NotFoundException({ code: "REFLEX_NOT_FOUND" });
    if (r.status !== "PENDING") throw new ConflictException({ code: "REFLEX_NOT_PENDING", status: r.status });
    return this.prisma.reflexAuthorisation.update({ where: { id }, data: { status: "REJECTED", decidedBy: u.staffId, decidedAt: new Date() } });
  }
  reflexList(orgId: string, orderId: string) { return this.prisma.reflexAuthorisation.findMany({ where: { orgId, orderId }, orderBy: { requestedAt: "desc" } }); }
}
