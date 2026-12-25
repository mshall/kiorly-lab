import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { currentLocation, delayReasons, deliveryStatus, labelPrints, turnaroundClocks, type LookupInput } from "./accession-lookup.core";

const T0 = new Date("2027-03-01T08:00:00Z");
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const base = (over: Partial<LookupInput> = {}): LookupInput => ({
  now: min(600),
  specimen: { id: "s1", accessionNumber: "A1", status: "RECEIVED", specimenType: "SERUM", rejectionReason: null, labelsPrinted: 1, createdAt: T0 },
  custody: [], storage: [], manifests: [], recollection: null, referral: null, audits: [], versions: [], deliveries: [], tat: [], staffNames: {}, ...over,
});

describe("G01 S08 accession lookup core (pure)", () => {
  it("turnaround clock: MET, MET_LATE, OVERDUE, RUNNING and NO_TARGET come only from the configured target", () => {
    const c = turnaroundClocks([
      { testCode: "A", tatMinutes: 60, startedAt: T0, releasedAt: min(59) },
      { testCode: "B", tatMinutes: 60, startedAt: T0, releasedAt: min(61) },
      { testCode: "C", tatMinutes: 60, startedAt: T0, releasedAt: null },
      { testCode: "D", tatMinutes: 60, startedAt: min(580), releasedAt: null },
      { testCode: "E", tatMinutes: null, startedAt: T0, releasedAt: null },
    ], min(600));
    assert.deepEqual(c.map((x) => x.state), ["MET", "MET_LATE", "OVERDUE", "RUNNING", "NO_TARGET"]);
    assert.equal(c[4]!.dueAt, null);
    assert.equal(c[0]!.elapsedMinutes, 59);
  });

  it("location: an open storage slot wins, then a live manifest, then the last custody location, else UNKNOWN", () => {
    const i = base({ custody: [{ type: "COLLECTED", actorId: "u", location: "Room 1", note: null, occurredAt: min(1) }] });
    assert.equal(currentLocation(i).kind, "CUSTODY");
    assert.equal(currentLocation({ ...i, manifests: [{ number: "M1", status: "IN_TRANSIT", itemStatus: "PACKED", events: [] }] }).kind, "IN_TRANSIT");
    assert.deepEqual(currentLocation({ ...i, storage: [{ unitName: "F1", slot: "A3", assignedAt: min(5), releasedAt: null }] }), { kind: "STORAGE", location: "F1/A3", since: min(5).toISOString() });
    assert.equal(currentLocation({ ...i, storage: [{ unitName: "F1", slot: "A3", assignedAt: min(5), releasedAt: min(9) }], custody: [] }).kind, "UNKNOWN");
  });

  it("delay reasons are recorded facts only: nothing is reported for a plain specimen however old it is", () => {
    assert.deepEqual(delayReasons(base({ now: new Date("2030-01-01T00:00:00Z") })), []);
    const r = delayReasons(base({ specimen: { ...base().specimen, status: "REJECTED", rejectionReason: "HAEMOLYSED" }, recollection: { status: "REQUESTED", reason: "HAEMOLYSED", createdAt: min(3) } }));
    assert.deepEqual(r.map((d) => d.code), ["SPECIMEN_REJECTED", "RECOLLECTION_REQUESTED"]);
  });

  it("a label mismatch block is a delay only until a later good scan", () => {
    const blocked = { type: "LABEL_MISMATCH_BLOCKED", actorId: "u", location: null, note: "scan", occurredAt: min(10) };
    assert.deepEqual(delayReasons(base({ custody: [blocked] })).map((d) => d.code), ["LABEL_MISMATCH_BLOCKED"]);
    assert.deepEqual(delayReasons(base({ custody: [blocked, { ...blocked, type: "RECEIVED", occurredAt: min(11) }] })), []);
  });

  it("referral is late only against a published turnaround and only while not returned", () => {
    const sent = new Date(T0.getTime());
    const mk = (over: object) => base({ now: new Date(T0.getTime() + 25 * 3_600_000), referral: { number: "R1", status: "SENT", sentAt: sent, returnedAt: null, failReason: null, tatHours: 24, ...over } });
    assert.deepEqual(delayReasons(mk({})).map((d) => d.code), ["REFERRAL_LATE"]);
    assert.deepEqual(delayReasons(mk({ tatHours: null })), [], "no published turnaround: no judgement");
    assert.deepEqual(delayReasons(mk({ status: "RETURNED", returnedAt: new Date() })), []);
    assert.deepEqual(delayReasons(mk({ status: "FAILED", failReason: "UNSUITABLE" })).map((d) => d.code), ["REFERRAL_FAILED"]);
  });

  it("label prints separate the first print from authorised reprints and carry reason and authoriser", () => {
    const p = labelPrints([
      { action: "specimen.label_reprint", actorId: "b", at: min(9), meta: { reason: "LABEL_DAMAGED", authorisedBy: "b" } },
      { action: "specimen.label_print", actorId: "a", at: min(2), meta: null },
      { action: "specimen.accession", actorId: "a", at: min(1), meta: null },
    ], { a: "Ann" });
    assert.deepEqual(p.map((x) => [x.kind, x.reason, x.actorName]), [["PRINT", null, "Ann"], ["REPRINT", "LABEL_DAMAGED", null]]);
  });

  it("delivery status takes the latest delivery per recipient and channel of the CURRENT version", () => {
    const v = (id: string, version: number, ch: string[]) => ({ id, version, signedBy: "s", signedAt: min(1), correctionReason: null, revoked: false, releasedChannels: ch, releasedAt: min(2) });
    const d = (rv: string, st: string, at: number, att = 1) => ({ reportVersionId: rv, recipientType: "PATIENT", channel: "WHATSAPP", status: st, attempt: att, createdAt: min(at) });
    assert.equal(deliveryStatus([v("v1", 1, [])], []).state, "NOT_RELEASED");
    assert.equal(deliveryStatus([v("v1", 1, ["PRINTED"])], []).state, "RELEASED_NO_DELIVERY_RECORD");
    assert.equal(deliveryStatus([v("v1", 1, ["PRINTED"])], [d("v1", "FAILED", 3), d("v1", "SENT", 4, 2)]).state, "DELIVERED", "a retry that succeeded");
    assert.equal(deliveryStatus([v("v1", 1, ["PRINTED"]), v("v2", 2, ["PRINTED"])], [d("v1", "SENT", 3)]).state, "RELEASED_NO_DELIVERY_RECORD", "an old version's delivery does not count for the corrected one");
    assert.equal(deliveryStatus([v("v1", 1, ["PRINTED"])], [d("v1", "FAILED", 3)]).state, "FAILED");
  });
});
