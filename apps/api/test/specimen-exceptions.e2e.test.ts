import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, toProcessing } from "./helpers/app";

/** ADR-084 / L-P0-7: authorised, witnessed, audited specimen exceptions; global specimen id. */
describe("specimen exception path and global specimen id", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("every specimen has an opaque global id, unique across organisations, found only inside its own organisation", async () => {
    const other = await makeLab(t);
    const a = await makeOrder(t, lab, ["GLU"]); const b = await makeOrder(t, other, ["GLU"]);
    const sa = (await call(t, "GET", `/specimens/${a.specimens[0].id}`, { token: T().RECEPTION })).body;
    const sb = (await call(t, "GET", `/specimens/${b.specimens[0].id}`, { token: other.tokens.RECEPTION })).body;
    assert.match(sa.globalId, /^kxsp_[0-9a-f]{32}$/); assert.notEqual(sa.globalId, sb.globalId);
    assert.equal((await call(t, "GET", `/specimens/global/${sa.globalId}`, { token: T().TECHNOLOGIST })).body.id, a.specimens[0].id);
    assert.equal((await call(t, "GET", `/specimens/global/${sb.globalId}`, { token: T().TECHNOLOGIST })).status, 404, "another organisation's id is not resolvable");
    const aliquots = await call(t, "POST", `/specimens/${a.specimens[0].id}/aliquots`, { token: T().TECHNOLOGIST, body: { count: 1 } });
    void aliquots;
  });

  it("relabel: only an authorised person, a different active witness, a closed reason and a note; the old label stops matching and the new one works; chain of custody and audit record it", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Relabel Synthetic", phone: "+201000003301" } });
    const sp = f.specimens[0]!;
    await call(t, "POST", `/specimens/${sp.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: sp.barcode } });
    const body = (over: object = {}) => ({ newBarcode: "REL-0001-X", reason: "LABEL_DAMAGED", note: "label torn at the barcode", witnessId: lab.staff.TECHNOLOGIST.id, ...over });
    const post = (b: object, who: keyof Lab["tokens"] = "SUPERVISOR") => call(t, "POST", `/specimens/${sp.id}/exception/relabel`, { token: T()[who], body: b });
    assert.equal((await post(body(), "RECEPTION")).status, 403, "reception cannot");
    assert.equal((await post(body(), "TECHNOLOGIST")).status, 403, "technologist cannot");
    assert.equal((await post(body({ witnessId: lab.staff.SUPERVISOR.id }))).body.code, "WITNESS_MUST_BE_ANOTHER_PERSON");
    assert.equal((await post(body({ witnessId: "nope" }))).body.code, "WITNESS_INVALID");
    assert.equal((await post(body({ witnessId: lab.staff.RECEPTION.id }))).body.code, "WITNESS_INVALID", "witness must handle specimens");
    assert.equal((await post(body({ note: "short" }))).status, 400);
    assert.equal((await post(body({ reason: "BECAUSE" }))).status, 400);
    assert.equal((await post(body({ newBarcode: "a b" }))).body.code, "BARCODE_INVALID");
    const ok = await post(body());
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.deepEqual([ok.body.specimen.barcode, ok.body.specimen.labelsPrinted, ok.body.exception.fromBarcode], ["REL-0001-X", 0, sp.barcode]);
    assert.equal((await call(t, "POST", `/specimens/${sp.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: sp.barcode } })).body.code, "LABEL_MISMATCH", "the old label no longer matches");
    assert.equal((await call(t, "POST", `/specimens/${sp.id}/receive`, { token: T().TECHNOLOGIST, body: { scannedBarcode: "REL-0001-X" } })).status, 201);
    const chain = (await call(t, "GET", `/specimens/${sp.id}/custody`, { token: T().TECHNOLOGIST })).body.map((e: any) => e.type);
    assert.ok(chain.includes("RELABELED"));
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "specimen.relabel", entityId: sp.id } }));
    assert.equal((await call(t, "GET", `/specimens/${sp.id}/exceptions`, { token: T().TECHNOLOGIST })).body.length, 1);
    await assert.rejects(t.prisma.specimenException.update({ where: { id: ok.body.exception.id }, data: { note: "edited later" } }), /append|forbid|immutable|not allowed/i);
    await assert.rejects(t.prisma.specimenException.create({ data: { orgId: lab.orgId, specimenId: sp.id, kind: "RELABEL", reason: "OTHER", note: "same person twice", actorId: "x", witnessId: "x" } }), /witness_chk/);
    // a barcode already used in this lab is refused; a barcode in another state
    const g = await makeOrder(t, lab, ["GLU"]);
    await call(t, "POST", `/specimens/${g.specimens[0].id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: g.specimens[0].barcode } });
    assert.equal((await call(t, "POST", `/specimens/${g.specimens[0].id}/exception/relabel`, { token: T().SUPERVISOR, body: body({ newBarcode: "REL-0001-X" }) })).body.code, "BARCODE_IN_USE");
    // a rejected or never collected... pending specimens are not relabelled by this path (print again instead)
    const h = await makeOrder(t, lab, ["GLU"]);
    assert.equal((await call(t, "POST", `/specimens/${h.specimens[0].id}/exception/relabel`, { token: T().SUPERVISOR, body: body({ newBarcode: "REL-0002-X" }) })).body.code, "SPECIMEN_NOT_RELABELLABLE");
  });

  it("reassign: only within the same patient and lab, only a specimen with no tests and no results; never across patients", async () => {
    const p1 = { ...PATIENT, fullName: "Reassign Synthetic", phone: "+201000003302" };
    const o1 = await makeOrder(t, lab, ["GLU"], { patient: p1 });
    const o2 = await makeOrder(t, lab, ["TSH"], { patient: p1 });
    const stranger = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Other Person", phone: "+201000003399" } });
    const sp = o1.specimens[0]!;
    await call(t, "POST", `/specimens/${sp.id}/collect`, { token: T().RECEPTION, body: { scannedBarcode: sp.barcode } });
    const post = (toOrderId: string, extra: object = {}) => call(t, "POST", `/specimens/${sp.id}/exception/reassign`, { token: T().LAB_DIRECTOR, body: { toOrderId, reason: "PRE_PRINTED_LABEL_SWAP", note: "pre-printed tube used for the second order", witnessId: lab.staff.TECHNOLOGIST.id, ...extra } });
    assert.equal((await post(stranger.orderId)).body.code, "DIFFERENT_PATIENT");
    assert.equal((await post(o2.orderId)).body.code, "SPECIMEN_HAS_ORDER_ITEMS", "tests are tied to this specimen");
    // a spare tube with no tests attached (deferred accession) can move
    const spare = await t.prisma.specimen.create({ data: { orgId: lab.orgId, labId: lab.labId, orderId: o1.orderId, accessionNumber: `SPARE${Date.now()}`, barcode: `SPARE-${Date.now()}`, specimenType: "Serum", status: "COLLECTED" } });
    const ok = await call(t, "POST", `/specimens/${spare.id}/exception/reassign`, { token: T().LAB_DIRECTOR, body: { toOrderId: o2.orderId, reason: "PRE_PRINTED_LABEL_SWAP", note: "pre-printed tube used for the second order", witnessId: lab.staff.TECHNOLOGIST.id } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.specimen.orderId, o2.orderId);
    assert.ok((await call(t, "GET", `/specimens/${spare.id}/custody`, { token: T().TECHNOLOGIST })).body.some((e: any) => e.type === "REASSIGNED"));
    assert.equal((await call(t, "POST", `/specimens/${spare.id}/exception/reassign`, { token: T().LAB_DIRECTOR, body: { toOrderId: o2.orderId, reason: "OTHER", note: "moving to the same order again", witnessId: lab.staff.TECHNOLOGIST.id } })).body.code, "SAME_ORDER");
    // processing specimens are never moved
    await toProcessing(t, lab, o2);
    const proc = o2.specimens[0]!;
    assert.equal((await call(t, "POST", `/specimens/${proc.id}/exception/reassign`, { token: T().LAB_DIRECTOR, body: { toOrderId: o1.orderId, reason: "OTHER", note: "attempt to move a processing tube", witnessId: lab.staff.TECHNOLOGIST.id } })).body.code, "SPECIMEN_NOT_REASSIGNABLE");
  });
});
