import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { AuditIntegrityService } from "../src/audit/audit-integrity.service";
import { sealHashOf } from "../src/audit/audit-chain";

/** E48: the audit log is tamper-EVIDENT. A DB administrator can still change rows (we simulate that by switching the append-only trigger off); the chain shows it. */
describe("E48 audit tamper-evidence: hash chain, seals, verification", () => {
  let t: TestApp;
  const svc = () => t.app.get(AuditIntegrityService);
  const verify = (lab: Lab) => call(t, "GET", "/audit-logs/integrity", { token: lab.tokens.OWNER });
  const sealNow = (lab: Lab) => svc().seal(lab.orgId, lab.staff.OWNER.id, 0);
  const asAdmin = async (table: string, trigger: string, fn: () => Promise<unknown>) => {
    await t.prisma.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER ${trigger}`);
    try { await fn(); } finally { await t.prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER ${trigger}`); }
  };
  const busy = async (lab: Lab, n = 3) => { for (let i = 0; i < n; i++) await makeOrder(t, lab, ["GLU"], { patient: { fullName: `Chain ${Math.random()}`, dateOfBirth: "1990-01-01", sex: "F", phone: `+2010${Math.floor(Math.random() * 1e7)}` } }); };
  const rowsOf = (lab: Lab) => t.prisma.auditLog.findMany({ where: { orgId: lab.orgId }, orderBy: [{ at: "asc" }, { id: "asc" }] });

  before(async () => { t = await bootApp(); });
  after(async () => t.close());

  it("a fresh log verifies (nothing sealed yet), sealing is incremental, and an untouched chain stays valid", async () => {
    const lab = await makeLab(t);
    await busy(lab);
    let v = (await verify(lab)).body;
    assert.deepEqual([v.ok, v.seals, v.appendOnlyTrigger], [true, 0, true]);
    assert.ok(v.unsealedRows > 0);
    // the API seals with a safety lag, so rows younger than two minutes are left for the next seal
    const api = await call(t, "POST", "/audit-logs/integrity/seal", { token: lab.tokens.OWNER }); assert.equal(api.body.reason, "NOTHING_NEW_TO_SEAL", JSON.stringify([api.status, api.body]));
    const s1 = await sealNow(lab);
    assert.deepEqual([s1.sealed, s1.seq], [true, 1]);
    await busy(lab, 2);
    const s2 = await sealNow(lab);
    assert.deepEqual([s2.sealed, s2.seq], [true, 2]);
    v = (await verify(lab)).body;
    assert.equal(v.ok, true, JSON.stringify(v));
    assert.equal(v.seals >= 2, true);
    assert.equal(v.headHash, (await t.prisma.auditChainSeal.findFirstOrThrow({ where: { orgId: lab.orgId }, orderBy: { seq: "desc" } })).headHash);
    const viaApi = await call(t, "POST", "/audit-logs/integrity/seal", { token: lab.tokens.OWNER });
    assert.equal(viaApi.status, 201);
  });

  it("editing a sealed audit row is detected at the seal that covers it", async () => {
    const lab = await makeLab(t); await busy(lab); await sealNow(lab); await busy(lab, 1); await sealNow(lab);
    const rows = await rowsOf(lab);
    await asAdmin("AuditLog", "audit_log_append_only", () => t.prisma.auditLog.update({ where: { id: rows[1]!.id }, data: { action: "nothing.to.see" } }));
    const v = (await verify(lab)).body;
    assert.equal(v.ok, false);
    assert.deepEqual([v.failure.kind, v.failure.seq], ["ROWS_MODIFIED_REMOVED_OR_INSERTED", 1]);
  });

  it("an edit inside a later segment is pinned to that segment, earlier seals still hold", async () => {
    const lab = await makeLab(t); await busy(lab); await sealNow(lab); await busy(lab, 2); const s2 = await sealNow(lab);
    const rows = await rowsOf(lab);
    const target = rows[s2.rowCount! - 1]!; // the last sealed row, in segment 2
    await asAdmin("AuditLog", "audit_log_append_only", () => t.prisma.auditLog.update({ where: { id: target.id }, data: { meta: { forged: true } } }));
    const v = (await verify(lab)).body;
    assert.deepEqual([v.ok, v.failure.seq], [false, 2]);
  });

  it("deleting a sealed row, and back-dating an inserted row, are both detected", async () => {
    const del = await makeLab(t); await busy(del); await sealNow(del);
    const d0 = (await rowsOf(del))[2]!;
    await asAdmin("AuditLog", "audit_log_append_only", () => t.prisma.auditLog.delete({ where: { id: d0.id } }));
    const vd = (await verify(del)).body;
    assert.equal(vd.ok, false);
    assert.ok(["ROWS_MODIFIED_REMOVED_OR_INSERTED", "FEWER_ROWS_THAN_SEALED"].includes(vd.failure.kind), vd.failure.kind);

    const ins = await makeLab(t); await busy(ins); await sealNow(ins);
    const first = (await rowsOf(ins))[0]!;
    await t.prisma.auditLog.create({ data: { orgId: ins.orgId, actorId: null, action: "forged.entry", entityType: "X", entityId: "x", at: new Date(first.at.getTime() - 60_000) } });
    const vi = (await verify(ins)).body;
    assert.deepEqual([vi.ok, vi.failure.kind], [false, "ROWS_MODIFIED_REMOVED_OR_INSERTED"]);
  });

  it("a rewritten seal is caught (hash mismatch), and a consistent rewrite of one seal breaks the link or the rows", async () => {
    const lab = await makeLab(t); await busy(lab); await sealNow(lab); await busy(lab, 1); await sealNow(lab);
    const [s1, s2] = await t.prisma.auditChainSeal.findMany({ where: { orgId: lab.orgId }, orderBy: { seq: "asc" } });
    // 1) change a seal field without fixing its hash
    await asAdmin("AuditChainSeal", "audit_chain_seal_append_only", () => t.prisma.auditChainSeal.update({ where: { id: s1!.id }, data: { rowCount: s1!.rowCount - 1 } }));
    let v = (await verify(lab)).body;
    assert.deepEqual([v.ok, v.failure.kind, v.failure.seq], [false, "SEAL_TAMPERED", 1]);
    // 2) restore, then rewrite seal 1 consistently with a fake head: the rows no longer match it
    const fake = { orgId: lab.orgId, seq: 1, rowCount: s1!.rowCount, lastAuditId: s1!.lastAuditId, lastAt: s1!.lastAt, headHash: "f".repeat(64), prevSealHash: null };
    await asAdmin("AuditChainSeal", "audit_chain_seal_append_only", () => t.prisma.auditChainSeal.update({ where: { id: s1!.id }, data: { ...fake, sealHash: sealHashOf(fake) } }));
    v = (await verify(lab)).body;
    assert.deepEqual([v.ok, v.failure.kind], [false, "ROWS_MODIFIED_REMOVED_OR_INSERTED"]);
    assert.ok(s2);
  });

  it("removing the last seal is not silent: the head hash an operator pinned elsewhere no longer matches", async () => {
    const lab = await makeLab(t); await busy(lab); await sealNow(lab);
    const pinned = (await verify(lab)).body.headHash;
    await busy(lab, 1); await sealNow(lab);
    const latest = (await verify(lab)).body.headHash;
    assert.notEqual(pinned, latest, "the head moves with every seal, so an external copy detects a rolled-back seal table");
    const s2 = await t.prisma.auditChainSeal.findFirstOrThrow({ where: { orgId: lab.orgId }, orderBy: { seq: "desc" } });
    await asAdmin("AuditChainSeal", "audit_chain_seal_append_only", () => t.prisma.auditChainSeal.delete({ where: { id: s2.id } }));
    const v = (await verify(lab)).body;
    assert.equal(v.ok, true, "internally consistent after the rollback ...");
    assert.equal(v.headHash, pinned, "... but the head equals the older pinned value and the unsealed count grew, which an external anchor exposes");
    assert.ok(v.unsealedRows > 0);
  });

  it("the append-only trigger itself is checked", async () => {
    const lab = await makeLab(t); await busy(lab, 1);
    await asAdmin("AuditLog", "audit_log_append_only", async () => {
      const v = (await verify(lab)).body;
      assert.deepEqual([v.ok, v.appendOnlyTrigger, v.failure.kind], [false, false, "APPEND_ONLY_TRIGGER_MISSING_OR_DISABLED"]);
    });
    assert.equal((await verify(lab)).body.ok, true);
    await assert.rejects(t.prisma.auditLog.deleteMany({ where: { orgId: lab.orgId } }), /append-only/);
    await assert.rejects(t.prisma.auditChainSeal.deleteMany({ where: { orgId: lab.orgId } }).then(async () => { await sealNow(lab); return t.prisma.auditChainSeal.deleteMany({ where: { orgId: lab.orgId } }); }), /append-only/);
  });

  it("organisations are independent, permission is required, and batches larger than one page verify", async () => {
    const a = await makeLab(t), b = await makeLab(t);
    await t.prisma.auditLog.createMany({ data: Array.from({ length: 4300 }, (_, i) => ({ orgId: a.orgId, actorId: null, action: "bulk.row", entityType: "Bulk", entityId: String(i), at: new Date(Date.now() - 600_000 + i) })) });
    await busy(b, 1); await sealNow(b);
    await sealNow(a);
    const va = (await verify(a)).body;
    assert.deepEqual([va.ok, va.sealedRows >= 4300], [true, true]);
    for (const role of ["RECEPTION", "TECHNOLOGIST", "AUTHORIZED_SIGNATORY", "FINANCE"] as const) {
      assert.equal((await call(t, "GET", "/audit-logs/integrity", { token: a.tokens[role] })).status, 403, role);
      assert.equal((await call(t, "POST", "/audit-logs/integrity/seal", { token: a.tokens[role] })).status, 403, role);
    }
    // tampering with A does not touch B's verdict
    const first = (await rowsOf(a))[10]!;
    await asAdmin("AuditLog", "audit_log_append_only", () => t.prisma.auditLog.update({ where: { id: first.id }, data: { action: "tampered" } }));
    assert.equal((await verify(a)).body.ok, false);
    assert.equal((await verify(b)).body.ok, true);
    assert.equal((await call(t, "GET", "/audit-logs/integrity", { token: b.tokens.OWNER })).body.sealedRows, 1 + (await t.prisma.auditChainSeal.findFirstOrThrow({ where: { orgId: b.orgId } })).rowCount - 1);
  });

  it("the optional sweep seals every organisation and is a no-op when nothing is new", async () => {
    const lab = await makeLab(t); await busy(lab, 1);
    const r = await svc().sealAll(0);
    assert.ok(r.orgs >= 1);
    assert.ok((await t.prisma.auditChainSeal.count({ where: { orgId: lab.orgId } })) >= 1);
    assert.deepEqual(await svc().seal(lab.orgId, null, 0), { sealed: false, reason: "NOTHING_NEW_TO_SEAL" }, "sealing again with nothing new changes nothing");
  });
});
