import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import { validateEvent } from "@kiorly/contracts";
import { randomUUID } from "node:crypto";
import { toWire } from "../common/contract-wire";
import { appConfig } from "../config/app-config";
import { PrismaService } from "../prisma/prisma.service";
import type { Db } from "../common/db";

/**
 * Event types this product emits. Every type below except LabFacilityRecordUpdated is in the contracts index (kiorly-contracts 1.25.0, producer kiorly-lab or,
 * for ReferralLink*, a shared producer: see the additive proposal for G-P1-03) and is schema-validated before it is stored. LabFacilityRecordUpdated is not an
 * event on the wire: it is the signed control-plane call `POST /api/v1/lab/facility-records` (contracts 1.18.0), so it keeps the envelope check only.
 */
export const LOCAL_EVENT_TYPES = ["LabFacilityRecordUpdated"] as const;
export const CONTRACT_EVENT_TYPES = [
  "LabResultReleased", "ReferralLinkCreated", "ReferralLinkRevoked", "LabReportRevoked", "LabStructuredResultsShared",
  "LabOrderCreated", "LabOrderStatusChanged", "LabCriticalEscalated", "LabReportCorrected", "LabInvoiceIssued", "LabPaymentRecorded",
  // G-P1-07 (contracts 1.37.0, producers kiorly-clinic and kiorly-lab): a merge decided in the Lab registry, behind lab.identity_events
  "PatientIdentityMerged",
  // OB-28 (contracts 1.72.0, producers include kiorly-lab): staff credential state changes, behind lab.credential_events (launch-locked OFF)
  "ProviderCredentialStatusChanged",
] as const;
export type LabEventType = (typeof CONTRACT_EVENT_TYPES)[number] | (typeof LOCAL_EVENT_TYPES)[number];

/**
 * G-P0-01: events that also go to the ordering Kiorly Clinic (opt-in, LAB_CLINIC_EVENTS=on, and only when that clinic configured a signed callback).
 * LabStructuredResultsShared is not fanned out from the vault copy: the clinic gets its OWN copy (consent KIORLY_CLINIC_IMPORT, see enqueueForClinic).
 */
export const CLINIC_EVENT_TYPES: readonly LabEventType[] = ["LabOrderStatusChanged", "LabResultReleased", "LabReportCorrected", "LabReportRevoked", "LabCriticalEscalated"];
/** Safety notices about a report the clinic already received. They carry no result content, so they follow an earlier release to that clinic (never a first share). */
const FOLLOWS_A_RELEASE: readonly LabEventType[] = ["LabReportCorrected", "LabReportRevoked"];
/** ADR-080 amendment (G-XP-05, 3 Dec 2026): the ordering clinic's own copy of the structured values, written only through enqueueForClinic. */
const CLINIC_ONLY_TYPES: readonly LabEventType[] = ["LabStructuredResultsShared"];
const CLINIC_IMPORT_CHANNELS = ["KIORLY_CLINIC_IMPORT", "KIORLY_NURSE_IMPORT"];
export const CLINIC_TARGET_PREFIX = "CLINIC:";

export interface EnqueueInput {
  orgId: string;
  type: LabEventType;
  aggregateType: string;
  aggregateId: string;
  data: Record<string, unknown>;
  /** Deterministic id => replayed enqueues collapse (idempotent). */
  eventId?: string;
}

/**
 * Transactional outbox (ADR-006/KX-09): rows are written in the SAME transaction as the state change.
 * Contract events are validated against @kiorly/contracts schemas BEFORE being stored, so an invalid event aborts the transaction.
 * Payloads never contain raw result values (KLCRIT03), except LabStructuredResultsShared to a consenting vault, which its schema governs.
 * One logical event can have several rows: one per target (KIORLY, and `CLINIC:<integrationClientId>` for the ordering clinic). They share `eventId`
 * (the consumer's de-dup key) and an ordering key per laboratory order, so a correction never overtakes the release it corrects.
 */
@Injectable()
export class OutboxService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  static buildEnvelope(id: string, e: EnqueueInput, occurredAt: Date, target = "KIORLY") {
    return { eventId: id, type: e.type, aggregateType: e.aggregateType, aggregateId: e.aggregateId, target, occurredAt: occurredAt.toISOString(), data: toWire(e.data) };
  }

  /** `order:<labOrderId>` for every event about one laboratory order; null for events without an order (they keep their order of arrival). */
  static orderingKey(e: Pick<EnqueueInput, "aggregateType" | "aggregateId" | "data">): string | null {
    const orderId = typeof e.data.orderId === "string" && e.data.orderId ? e.data.orderId : e.aggregateType === "LabOrder" ? e.aggregateId : null;
    return orderId ? `order:${orderId}` : null;
  }

  async enqueue(e: EnqueueInput, db: Db = this.prisma): Promise<string> {
    const occurredAt = new Date();
    const id = e.eventId ?? `evt_${randomUUID().replace(/-/g, "")}`;
    const envelope = OutboxService.buildEnvelope(id, e, occurredAt);
    if ((CONTRACT_EVENT_TYPES as readonly string[]).includes(e.type)) {
      const v = validateEvent(e.type, envelope);
      if (!v.valid) throw new BadRequestException({ code: "EVENT_CONTRACT_VIOLATION", errors: v.errors });
    } else {
      for (const k of ["eventId", "type", "aggregateType", "aggregateId", "occurredAt", "data"] as const) {
        if (!envelope[k]) throw new BadRequestException({ code: "EVENT_ENVELOPE_INVALID", field: k });
      }
    }
    // standalone tenants talk to no external service: the event is validated (same code path) but never stored
    const mode = await db.tenant.findUnique({ where: { id: e.orgId }, select: { integrationMode: true } });
    if (mode?.integrationMode === "STANDALONE") return id;
    const orderingKey = OutboxService.orderingKey(e);
    const sequence = typeof e.data.reportVersion === "number" ? e.data.reportVersion : null;
    const existing = await db.outboxEvent.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      await db.outboxEvent.create({
        data: { id, eventId: id, orgId: e.orgId, type: e.type, aggregateType: e.aggregateType, aggregateId: e.aggregateId, payload: envelope as unknown as Prisma.InputJsonValue, occurredAt, orderingKey, sequence },
      });
    }
    await this.fanOutToClinic(db, e, id, occurredAt, orderingKey, sequence);
    return id;
  }

  /**
   * ADR-080 amendment (G-XP-05): an event written ONLY for the ordering Kiorly Clinic (no Kiorly row). Used for LabStructuredResultsShared under the clinic's
   * own import consent (`consentEvidence.scope` = that import channel). Same gates as the fan-out (LAB_CLINIC_EVENTS=on, an active clinic client with a callback,
   * not STANDALONE); consent is checked again at dispatch. Returns the row id, or null when nothing was written.
   */
  async enqueueForClinic(e: EnqueueInput & { eventId: string }, db: Db = this.prisma): Promise<string | null> {
    if (!appConfig.clinicEvents() || !CLINIC_ONLY_TYPES.includes(e.type)) return null;
    const ev = e.data.consentEvidence as { channel?: string; scope?: string[] } | undefined;
    if (!ev?.channel || !CLINIC_IMPORT_CHANNELS.includes(ev.channel) || !ev.scope?.includes(ev.channel)) throw new BadRequestException({ code: "CLINIC_CONSENT_EVIDENCE_REQUIRED" });
    const mode = await db.tenant.findUnique({ where: { id: e.orgId }, select: { integrationMode: true } });
    if (mode?.integrationMode === "STANDALONE") return null;
    const orderingKey = OutboxService.orderingKey(e);
    if (!orderingKey) return null;
    const sequence = typeof e.data.reportVersion === "number" ? e.data.reportVersion : null;
    return this.fanOutToClinic(db, e, e.eventId, new Date(), orderingKey, sequence, true);
  }

  /**
   * G-P0-01: the same event, signed for the ordering Kiorly Clinic. Only when switched on (LAB_CLINIC_EVENTS=on), the order was placed by an active
   * KIORLY_CLINIC or KIORLY_NURSE client of this organisation that configured a callback, and the share is allowed:
   * a release must include the clinic channel (consent recorded at release); a correction or revocation follows an earlier release to that clinic.
   * Consent is checked again at dispatch (OutboxDispatcher): a withdrawal before delivery suppresses the row.
   */
  private async fanOutToClinic(db: Db, e: EnqueueInput, eventId: string, occurredAt: Date, orderingKey: string | null, sequence: number | null, clinicOnly = false): Promise<string | null> {
    if (!appConfig.clinicEvents() || !orderingKey || !(clinicOnly ? CLINIC_ONLY_TYPES : CLINIC_EVENT_TYPES).includes(e.type)) return null;
    const orderId = orderingKey.slice("order:".length);
    const order = await db.labOrder.findFirst({ where: { id: orderId, orgId: e.orgId }, select: { sourceClientId: true, sourceRef: true, electronicOrderId: true } });
    if (!order?.sourceClientId) return null;
    const client = await db.integrationClient.findFirst({ where: { id: order.sourceClientId, orgId: e.orgId, active: true, source: { in: ["KIORLY_CLINIC", "KIORLY_NURSE"] } }, select: { id: true, callbackUrl: true } });
    if (!client?.callbackUrl) return null;
    const target = `${CLINIC_TARGET_PREFIX}${client.id}`;
    if (e.type === "LabResultReleased") {
      const channels = Array.isArray(e.data.channels) ? (e.data.channels as string[]) : [];
      if (!channels.includes("KIORLY_CLINIC")) return null;
    }
    if (FOLLOWS_A_RELEASE.includes(e.type)) {
      const released = await db.outboxEvent.findFirst({ where: { orgId: e.orgId, target, orderingKey, type: "LabResultReleased" }, select: { id: true } });
      if (!released) return null;
    }
    const rowId = `${eventId}~${client.id}`;
    if (await db.outboxEvent.findUnique({ where: { id: rowId }, select: { id: true } })) return rowId;
    // The Clinic places an event by its OWN order id first (`labOrderId`, as the Kiorly relay sends it), else by the lab's id learned from a status event.
    // Direct delivery carries it too, so a correction or revocation is placed even when no status event reached the Clinic: the issuer's electronic-order id,
    // else the order's sourceRef (the Clinic's order id on an integration order).
    const eo = order.electronicOrderId ? await db.electronicLabOrder.findUnique({ where: { id: order.electronicOrderId }, select: { labOrderId: true } }) : null;
    const clinicOrderRef = eo?.labOrderId ?? order.sourceRef ?? null;
    const data = clinicOrderRef && e.data.labOrderId === undefined ? { ...e.data, labOrderId: clinicOrderRef } : e.data;
    const envelope = OutboxService.buildEnvelope(eventId, { ...e, data }, occurredAt, "KIORLY_CLINIC");
    const v = (CONTRACT_EVENT_TYPES as readonly string[]).includes(e.type) ? validateEvent(e.type, envelope) : { valid: true };
    if (!v.valid) throw new BadRequestException({ code: "EVENT_CONTRACT_VIOLATION", target: "KIORLY_CLINIC", errors: (v as { errors?: unknown }).errors });
    await db.outboxEvent.create({
      data: { id: rowId, eventId, orgId: e.orgId, type: e.type, aggregateType: e.aggregateType, aggregateId: e.aggregateId, payload: envelope as unknown as Prisma.InputJsonValue, occurredAt, orderingKey, sequence, target },
    });
    return rowId;
  }
}
