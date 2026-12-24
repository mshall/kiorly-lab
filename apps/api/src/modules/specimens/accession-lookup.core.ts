/**
 * G01 S08: accession lookup read model (pure, no I/O). One accession number answers: where is it now, who handled it and when, why is it late, which label
 * prints and reprints exist, which report versions exist, who signed, and was the report delivered.
 *
 * Rules (S08: "use approved clinical policies only, do not invent clinical thresholds"):
 *  - a delay reason is only ever a RECORDED fact (a rejection, a recollection request, a transport not yet received, a blocked label scan, a missing manifest
 *    item, a courier DELAYED event, a late referral against the partner's own published turnaround). Nothing here decides that a duration is "too long".
 *  - a turnaround clock compares elapsed time with the test's configured `tatMinutes` (catalogue value). No target configured = state NO_TARGET.
 *  - no patient name or contact data is part of the view.
 */

export type DelayCode =
  | "SPECIMEN_REJECTED"
  | "RECOLLECTION_REQUESTED"
  | "TRANSPORT_NOT_RECEIVED"
  | "LABEL_MISMATCH_BLOCKED"
  | "MANIFEST_ITEM_MISSING"
  | "COURIER_DELAYED"
  | "REFERRAL_LATE"
  | "REFERRAL_FAILED";

export interface CustodyIn { type: string; actorId: string; location: string | null; note: string | null; occurredAt: Date }
export interface StorageIn { unitName: string; slot: string; assignedAt: Date; releasedAt: Date | null }
export interface ManifestIn { number: string; status: string; itemStatus: string; events: { status: string; at: Date; location: string | null }[] }
export interface RecollectionIn { status: string; reason: string; createdAt: Date }
export interface ReferralIn { number: string; status: string; sentAt: Date | null; returnedAt: Date | null; failReason: string | null; tatHours: number | null }
export interface AuditIn { action: string; actorId: string | null; at: Date; meta: Record<string, unknown> | null }
export interface VersionIn { id: string; version: number; signedBy: string; signedAt: Date; correctionReason: string | null; revoked: boolean; releasedChannels: string[]; releasedAt: Date | null }
export interface DeliveryIn { reportVersionId: string; recipientType: string; channel: string; status: string; attempt: number; createdAt: Date }
export interface TatIn { testCode: string; tatMinutes: number | null; startedAt: Date; releasedAt: Date | null }

export interface LookupInput {
  now: Date;
  specimen: { id: string; accessionNumber: string; status: string; specimenType: string; rejectionReason: string | null; labelsPrinted: number; createdAt: Date };
  custody: CustodyIn[];
  storage: StorageIn[];
  manifests: ManifestIn[];
  recollection: RecollectionIn | null;
  referral: ReferralIn | null;
  audits: AuditIn[];
  versions: VersionIn[] | null; // null = caller may not read reports
  deliveries: DeliveryIn[] | null;
  tat: TatIn[];
  staffNames: Record<string, string>;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function currentLocation(i: Pick<LookupInput, "custody" | "storage" | "manifests" | "specimen">) {
  const stored = i.storage.filter((s) => !s.releasedAt).sort((a, b) => b.assignedAt.getTime() - a.assignedAt.getTime())[0];
  if (stored) return { kind: "STORAGE", location: `${stored.unitName}/${stored.slot}`, since: iso(stored.assignedAt) };
  const live = i.manifests.find((m) => ["DISPATCHED", "IN_TRANSIT"].includes(m.status) && m.itemStatus === "PACKED");
  if (live) return { kind: "IN_TRANSIT", location: `manifest ${live.number}`, since: iso(live.events.at(-1)?.at ?? null) };
  const last = [...i.custody].filter((c) => c.location).sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
  if (last) return { kind: "CUSTODY", location: last.location, since: iso(last.occurredAt) };
  return { kind: "UNKNOWN", location: null, since: null };
}

export function handlers(custody: CustodyIn[], names: Record<string, string>) {
  const by = new Map<string, { staffId: string; events: number; firstAt: Date; lastAt: Date; types: Set<string> }>();
  for (const c of [...custody].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())) {
    const h = by.get(c.actorId) ?? { staffId: c.actorId, events: 0, firstAt: c.occurredAt, lastAt: c.occurredAt, types: new Set<string>() };
    h.events += 1; h.lastAt = c.occurredAt; h.types.add(c.type); by.set(c.actorId, h);
  }
  return [...by.values()].map((h) => ({ staffId: h.staffId, displayName: names[h.staffId] ?? null, events: h.events, firstAt: iso(h.firstAt), lastAt: iso(h.lastAt), types: [...h.types] }));
}

export function delayReasons(i: LookupInput) {
  const out: { code: DelayCode; since: string | null; detail: string | null }[] = [];
  const sp = i.specimen;
  if (sp.status === "REJECTED") out.push({ code: "SPECIMEN_REJECTED", since: null, detail: sp.rejectionReason });
  if (i.recollection && ["REQUESTED", "NOTIFIED"].includes(i.recollection.status)) out.push({ code: "RECOLLECTION_REQUESTED", since: iso(i.recollection.createdAt), detail: i.recollection.reason });
  if (sp.status === "IN_TRANSIT") {
    const started = [...i.custody].filter((c) => c.type === "TRANSPORT_STARTED").sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
    out.push({ code: "TRANSPORT_NOT_RECEIVED", since: iso(started?.occurredAt ?? null), detail: null });
  }
  const blocked = [...i.custody].filter((c) => c.type === "LABEL_MISMATCH_BLOCKED").sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
  if (blocked) {
    const resolvedAfter = i.custody.some((c) => c.occurredAt > blocked.occurredAt && ["RECEIVED", "PROCESSING_STARTED", "COLLECTED", "RELABELED"].includes(c.type));
    if (!resolvedAfter) out.push({ code: "LABEL_MISMATCH_BLOCKED", since: iso(blocked.occurredAt), detail: blocked.note });
  }
  for (const m of i.manifests) {
    if (m.itemStatus === "MISSING") out.push({ code: "MANIFEST_ITEM_MISSING", since: iso(m.events.at(-1)?.at ?? null), detail: m.number });
    const delayed = m.events.filter((e) => e.status === "DELAYED").at(-1);
    if (delayed && !["RECEIVED", "DELIVERED", "CANCELLED"].includes(m.status)) out.push({ code: "COURIER_DELAYED", since: iso(delayed.at), detail: m.number });
  }
  const r = i.referral;
  if (r) {
    if (r.status === "FAILED") out.push({ code: "REFERRAL_FAILED", since: null, detail: r.failReason });
    if (r.tatHours != null && r.sentAt && !r.returnedAt && !["RETURNED", "FAILED", "REJECTED", "CANCELLED"].includes(r.status)) {
      const due = new Date(r.sentAt.getTime() + r.tatHours * 3_600_000);
      if (i.now > due) out.push({ code: "REFERRAL_LATE", since: iso(due), detail: r.number });
    }
  }
  return out;
}

export function labelPrints(audits: AuditIn[], names: Record<string, string>) {
  return audits
    .filter((a) => a.action === "specimen.label_print" || a.action === "specimen.label_reprint")
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((a) => ({
      kind: a.action === "specimen.label_reprint" ? "REPRINT" : "PRINT",
      at: iso(a.at), actorId: a.actorId, actorName: a.actorId ? names[a.actorId] ?? null : null,
      reason: typeof a.meta?.reason === "string" ? a.meta.reason : null,
      authorisedBy: typeof a.meta?.authorisedBy === "string" ? a.meta.authorisedBy : null,
    }));
}

export type TatState = "NO_TARGET" | "RUNNING" | "MET" | "OVERDUE" | "MET_LATE";

/** Turnaround clock per test: elapsed against the catalogue target. Target absent => NO_TARGET (never a default). */
export function turnaroundClocks(tat: TatIn[], now: Date) {
  return tat.map((t) => {
    const end = t.releasedAt ?? now;
    const elapsedMinutes = Math.max(0, Math.floor((end.getTime() - t.startedAt.getTime()) / 60_000));
    if (t.tatMinutes == null) return { testCode: t.testCode, tatMinutes: null, startedAt: iso(t.startedAt), dueAt: null, releasedAt: iso(t.releasedAt), elapsedMinutes, state: "NO_TARGET" as TatState };
    const dueAt = new Date(t.startedAt.getTime() + t.tatMinutes * 60_000);
    const state: TatState = t.releasedAt ? (t.releasedAt <= dueAt ? "MET" : "MET_LATE") : now > dueAt ? "OVERDUE" : "RUNNING";
    return { testCode: t.testCode, tatMinutes: t.tatMinutes, startedAt: iso(t.startedAt), dueAt: iso(dueAt), releasedAt: iso(t.releasedAt), elapsedMinutes, state };
  });
}

export type DeliveryState = "NOT_RELEASED" | "RELEASED_NO_DELIVERY_RECORD" | "DELIVERED" | "PARTIAL" | "FAILED";

export function deliveryStatus(versions: VersionIn[], deliveries: DeliveryIn[]) {
  const current = [...versions].sort((a, b) => b.version - a.version)[0];
  if (!current || current.releasedChannels.length === 0) return { state: "NOT_RELEASED" as DeliveryState, version: current?.version ?? null, channels: [], deliveries: [] as unknown[] };
  const rows = deliveries.filter((d) => d.reportVersionId === current.id);
  const latest = new Map<string, DeliveryIn>();
  for (const d of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) latest.set(`${d.recipientType}|${d.channel}`, d);
  const list = [...latest.values()];
  let state: DeliveryState;
  if (list.length === 0) state = "RELEASED_NO_DELIVERY_RECORD";
  else if (list.every((d) => d.status === "SENT")) state = "DELIVERED";
  else if (list.every((d) => d.status === "FAILED")) state = "FAILED";
  else state = "PARTIAL";
  return { state, version: current.version, channels: current.releasedChannels, deliveries: list.map((d) => ({ recipientType: d.recipientType, channel: d.channel, status: d.status, attempt: d.attempt, at: iso(d.createdAt) })) };
}

export function buildAccessionLookup(i: LookupInput) {
  const timeline = [...i.custody].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()).map((c) => ({ type: c.type, at: iso(c.occurredAt), actorId: c.actorId, location: c.location }));
  const reports = i.versions && i.deliveries
    ? (() => {
        const sorted = [...i.versions].sort((a, b) => a.version - b.version);
        const latest = sorted.at(-1);
        const signer = latest ? { staffId: latest.signedBy, displayName: i.staffNames[latest.signedBy] ?? null, signedAt: iso(latest.signedAt), version: latest.version } : null;
        return {
          versions: sorted.map((v) => ({ version: v.version, signedAt: iso(v.signedAt), signedBy: v.signedBy, signatoryName: i.staffNames[v.signedBy] ?? null, correctionReason: v.correctionReason, revoked: v.revoked, releasedAt: iso(v.releasedAt), current: v === latest })),
          signatory: signer,
          delivery: deliveryStatus(sorted, i.deliveries),
        };
      })()
    : null;
  return {
    accessionNumber: i.specimen.accessionNumber,
    specimen: { id: i.specimen.id, status: i.specimen.status, specimenType: i.specimen.specimenType, createdAt: iso(i.specimen.createdAt) },
    currentLocation: currentLocation(i),
    handlers: handlers(i.custody, i.staffNames),
    timeline,
    delayReasons: delayReasons(i),
    labelPrints: labelPrints(i.audits, i.staffNames),
    turnaround: turnaroundClocks(i.tat, i.now),
    reports,
  };
}
