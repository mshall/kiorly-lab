import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, enterAndTechValidate, makeLab, makeOrder, releaseOrder, toProcessing } from "./helpers/app";

/** L-P1-13: read-only FHIR R4 export from existing data. Off by default, tenant-scoped, released results only. Mapping only: no conformance or certification is claimed. */
describe("FHIR R4 read-only export", () => {
  let t: TestApp;
  let lab: Lab;
  let other: Lab;
  let released: { orderId: string; specimens: { id: string; barcode: string }[] };
  let patientId: string;
  let reportId: string;
  const T = () => lab.tokens;
  const get = (path: string, token = T().LAB_DIRECTOR) => call(t, "GET", `/fhir${path}`, { token });
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => { await t.close(); });

  it("is OFF by default: every FHIR route answers an OperationOutcome 403 and nothing is read", async () => {
    assert.equal((await call(t, "GET", "/fhir-export/settings", { token: T().LAB_DIRECTOR })).body.enabled, false);
    const r = await get("/Patient");
    assert.equal(r.status, 403); assert.equal(r.body.resourceType, "OperationOutcome"); assert.match(r.headers.get("content-type") ?? "", /application\/fhir\+json/);
    assert.equal((await get("/metadata")).status, 403);
    assert.equal(await t.prisma.auditLog.count({ where: { orgId: lab.orgId, action: { startsWith: "fhir_export." } } }), 0, "a refused read is not a read");
  });

  it("switching on needs settings.manage; the export needs fhir.read; reception cannot read it", async () => {
    assert.equal((await call(t, "PUT", "/fhir-export/settings", { token: T().RECEPTION, body: { enabled: true } })).status, 403);
    const on = await call(t, "PUT", "/fhir-export/settings", { token: T().LAB_DIRECTOR, body: { enabled: true } });
    assert.equal(on.body.enabled, true); assert.match(on.body.conformance, /not certified/);
    assert.equal((await get("/Patient", T().RECEPTION)).status, 403);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "fhir_export.setting" } }));
    // data: one released order, one order still being worked on
    const f = await makeOrder(t, lab, ["GLU", "CBC"]);
    ({ reportId } = await releaseOrder(t, lab, f));
    released = f;
    patientId = (await t.prisma.labOrder.findUniqueOrThrow({ where: { id: f.orderId } })).patientId;
    const wip = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, wip);
    await enterAndTechValidate(t, lab, wip.orderId, { GLU: 111 });
    (globalThis as any).__fhirWip = wip;
  });

  it("capability statement says what this is and is not", async () => {
    const m = await get("/metadata");
    assert.equal(m.status, 200); assert.equal(m.body.resourceType, "CapabilityStatement"); assert.equal(m.body.fhirVersion, "4.0.1");
    assert.match(m.body.description, /not certified/); assert.match(m.body.description, /not conformance tested/);
    assert.deepEqual(m.body.rest[0].resource.map((r: any) => r.type), ["Patient", "ServiceRequest", "Specimen", "Observation", "DiagnosticReport"]);
    assert.ok(m.body.rest[0].resource.every((r: any) => r.interaction.every((i: any) => ["read", "search-type"].includes(i.code))), "read-only: no write interaction is declared");
  });

  it("Patient, ServiceRequest, Specimen: mapped from the records, scoped to the patient filter", async () => {
    const p = await get(`/Patient/${patientId}`);
    assert.equal(p.status, 200); assert.equal(p.body.resourceType, "Patient"); assert.equal(p.body.name[0].text, "Amira Test"); assert.equal(p.body.gender, "female"); assert.equal(p.body.birthDate, "1990-05-10");
    assert.ok(!JSON.stringify(p.body).includes("nationalId"));
    const sr = await get(`/ServiceRequest?patient=${patientId}`);
    assert.equal(sr.body.resourceType, "Bundle"); assert.equal(sr.body.type, "searchset");
    const mine = sr.body.entry.map((e: any) => e.resource).filter((r: any) => r.subject.reference === `Patient/${patientId}`);
    assert.ok(mine.length >= 3, `service requests: ${mine.length}`);
    assert.ok(mine.every((r: any) => r.intent === "order" && r.code.coding.some((c: any) => c.system === "urn:kiorly-lab:test")));
    assert.ok(mine.some((r: any) => r.status === "completed"));
    const sp = await get(`/Specimen?patient=${patientId}`);
    assert.ok(sp.body.entry.length >= 2); assert.ok(sp.body.entry.every((e: any) => e.resource.subject.reference === `Patient/${patientId}` && e.resource.accessionIdentifier.value));
    const one = await get(`/Specimen/${released.specimens[0].id}`);
    assert.equal(one.body.id, released.specimens[0].id);
  });

  it("Observation: only released results, with value, unit, flag and reference range; a result still in validation is never exported", async () => {
    const wip = (globalThis as any).__fhirWip;
    const wipResult = await t.prisma.result.findFirstOrThrow({ where: { orgId: lab.orgId, specimenId: wip.specimens[0].id } });
    assert.notEqual(wipResult.status, "RELEASED");
    assert.equal((await get(`/Observation/${wipResult.id}`)).status, 404, "unreleased: not found");
    const obs = await get(`/Observation?patient=${patientId}&_count=100`);
    const list = obs.body.entry.map((e: any) => e.resource);
    const dbReleased = await t.prisma.result.count({ where: { orgId: lab.orgId, status: "RELEASED", specimen: { order: { patientId } } } });
    assert.equal(list.length, dbReleased); assert.ok(dbReleased >= 4);
    assert.ok(!list.some((o: any) => o.id === wipResult.id));
    assert.ok(list.every((o: any) => o.status === "final" && o.category[0].coding[0].code === "laboratory" && o.subject.reference === `Patient/${patientId}` && o.specimen.reference.startsWith("Specimen/") && o.issued));
    const glu = list.find((o: any) => o.code.coding.some((c: any) => c.code === "GLU"));
    assert.equal(glu.valueQuantity.value, 85); assert.equal(glu.valueQuantity.unit, "mg/dL"); assert.ok(!("system" in glu.valueQuantity), "no UCUM claim is made");
    assert.equal(glu.interpretation[0].coding[0].code, "N");
    assert.ok(glu.referenceRange?.[0]);
    assert.ok(glu.basedOn[0].reference.startsWith("ServiceRequest/"));
    assert.ok((await get(`/ServiceRequest/${glu.basedOn[0].reference.split("/")[1]}`)).status === 200, "basedOn resolves");
  });

  it("DiagnosticReport: final, references the released observations, which resolve", async () => {
    const dr = await get(`/DiagnosticReport/${reportId}`);
    assert.equal(dr.status, 200); assert.equal(dr.body.status, "final"); assert.equal(dr.body.subject.reference, `Patient/${patientId}`);
    assert.ok(dr.body.result.length >= 4);
    for (const r of dr.body.result) { const o = await get(`/${r.reference}`); assert.equal(o.status, 200, r.reference); assert.equal(o.body.status, "final"); }
    assert.ok(dr.body.specimen.length >= 2);
    const list = await get(`/DiagnosticReport?patient=${patientId}`);
    assert.ok(list.body.entry.some((e: any) => e.resource.id === reportId));
  });

  it("a revoked report is exported as entered-in-error with no result list (the revoke workflow itself has its own tests)", async () => {
    // mark the report's verification revoked directly (the revoke workflow has its own tests); the export must say entered-in-error and drop the result list
    const v = await t.prisma.reportVerification.findUnique({ where: { reportVersionId: reportId } });
    assert.ok(v, "a freshly signed report has a verification row");
    await t.prisma.$executeRawUnsafe(`ALTER TABLE "ReportVerification" DISABLE TRIGGER USER`);
    try {
      await t.prisma.reportVerification.update({ where: { reportVersionId: reportId }, data: { revokedAt: new Date(), revokedBy: "test", revokedReason: "synthetic" } });
      const dr = await get(`/DiagnosticReport/${reportId}`);
      assert.equal(dr.body.status, "entered-in-error"); assert.equal(dr.body.result, undefined);
    } finally {
      await t.prisma.reportVerification.update({ where: { reportVersionId: reportId }, data: { revokedAt: null, revokedBy: null, revokedReason: null } });
      await t.prisma.$executeRawUnsafe(`ALTER TABLE "ReportVerification" ENABLE TRIGGER USER`);
    }
  });

  it("paging, errors and tenant isolation", async () => {
    const p1 = await get("/Observation?_count=2");
    assert.equal(p1.body.entry.length, 2); const next = p1.body.link.find((l: any) => l.relation === "next");
    assert.ok(next); const p2 = await call(t, "GET", next.url.replace("/api/v1", ""), { token: T().LAB_DIRECTOR });
    assert.equal(p2.status, 200); assert.ok(!p2.body.entry.some((e: any) => p1.body.entry.some((x: any) => x.resource.id === e.resource.id)), "page 2 does not repeat page 1");
    const bad = await get("/Encounter"); assert.equal(bad.status, 404); assert.equal(bad.body.resourceType, "OperationOutcome");
    const nf = await get("/Patient/nope"); assert.equal(nf.status, 404); assert.equal(nf.body.issue[0].code, "not-found");
    // another organisation: switched off for it, and once on, it sees none of this organisation's data
    assert.equal((await get("/Patient", other.tokens.LAB_DIRECTOR)).status, 403);
    await call(t, "PUT", "/fhir-export/settings", { token: other.tokens.LAB_DIRECTOR, body: { enabled: true } });
    assert.equal((await get(`/Patient/${patientId}`, other.tokens.LAB_DIRECTOR)).status, 404);
    assert.equal((await get(`/DiagnosticReport/${reportId}`, other.tokens.LAB_DIRECTOR)).status, 404);
    assert.equal((await get(`/Specimen/${released.specimens[0].id}`, other.tokens.LAB_DIRECTOR)).status, 404);
    assert.equal((await get("/Observation", other.tokens.LAB_DIRECTOR)).body.entry.length, 0);
    assert.equal((await get("/Patient", other.tokens.LAB_DIRECTOR)).body.entry.length, 0);
    // every read was audited with type and count only
    const a = await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "fhir_export.search", entityType: "Observation" } });
    assert.ok(a); assert.ok(!JSON.stringify(a.meta ?? {}).includes("Amira"));
    // read-only: no write route exists
    assert.ok([404, 405].includes((await call(t, "POST", "/fhir/Patient", { token: T().LAB_DIRECTOR, body: { resourceType: "Patient" } })).status));
    assert.ok([404, 405].includes((await call(t, "DELETE", `/fhir/Patient/${patientId}`, { token: T().LAB_DIRECTOR })).status));
    // switching off again hides it and deletes nothing
    await call(t, "PUT", "/fhir-export/settings", { token: T().LAB_DIRECTOR, body: { enabled: false } });
    assert.equal((await get("/Patient")).status, 403);
    assert.ok(await t.prisma.patientRef.findUnique({ where: { id: patientId } }));
  });
});
