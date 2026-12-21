import { COMMS_INGRESS_FLAG_STORED_KEY } from "../src/common/contract-wire";
import { CONTROL_PLANE_PRODUCT_KEY_HEADER } from "@kiorly/contracts";
const PK = CONTROL_PLANE_PRODUCT_KEY_HEADER.toLowerCase();
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { checkTemplateVariables, templateKeyFor, validateCommunicationRequest, verifyKiorlyRequest } from "@kiorly/contracts";
import { MessagingAdapter } from "../src/adapters/messaging.adapter";
import { MobilePushService } from "../src/adapters/mobile-push.adapter";
import { CommsHubService } from "../src/comms-hub/comms-hub.service";
import { OnCallService } from "../src/modules/critical/on-call.service";
import { type Lab, type TestApp, NORMAL, bootApp, call, makeLab, makeOrder, qcPass, releaseOrder, toProcessing } from "./helpers/app";

/**
 * ADR-101 part D: the Lab on the Kiorly communication hub, behind lab.comms_via_hub (launch-locked, OFF). A local fake hub verifies the product-key signature;
 * synthetic data only, no provider, no credentials. Proves: OFF = no change; shadow = legacy unchanged plus a dryRun copy; primary = the hub sends and the legacy
 * provider is skipped; signed, replay-safe status callbacks; critical values keep the local alert and escalation with the hub down and never wait on it.
 */
describe("ADR-101 Lab communications via the Kiorly hub", () => {
  let t: TestApp, lab: Lab;
  const SECRET = "synthetic-comms-request-secret", CB = "synthetic-comms-callback-secret";
  const seen: { path: string; body: any; ok: boolean }[] = [];
  let hubDown = false;
  let refuseSafety = false;
  let srv: Server;
  const saved: Record<string, string | undefined> = {};
  const ENV = ["KIORLY_COMMS_URL", "KIORLY_COMMS_PRODUCT_KEY", "KIORLY_COMMS_REQUEST_SECRET", "KIORLY_COMMS_CALLBACK_SECRETS"];
  const flagsOn = () => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: COMMS_INGRESS_FLAG_STORED_KEY, launchLocked: true, gateSatisfied: true }, { key: "lab.comms_via_hub", launchLocked: true, gateSatisfied: true }] } as never);
  const setMode = (m: string | null) => m === null ? t.prisma.configEntry.deleteMany({ where: { orgId: lab.orgId, key: "comms_hub.mode" } }) : t.prisma.configEntry.upsert({ where: { orgId_key_level_scope: { orgId: lab.orgId, key: "comms_hub.mode", level: "org", scope: lab.orgId } }, create: { orgId: lab.orgId, key: "comms_hub.mode", level: "org", scope: lab.orgId, value: m }, update: { value: m } });
  const hub = () => t.app.get(CommsHubService);
  const callback = (ev: object, secret = CB, ts = Math.floor(Date.now() / 1000)) => {
    const raw = JSON.stringify(ev);
    return call(t, "POST", "/webhooks/kiorly/communications", { rawBody: raw, headers: { "x-kiorly-timestamp": String(ts), "x-kiorly-signature": `sha256=${createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`, "x-kiorly-event-id": (ev as any).eventId } });
  };

  before(async () => {
    for (const k of ENV) saved[k] = process.env[k];
    srv = createServer((req, res) => {
      let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
        if (hubDown) { res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ code: "HUB_UNAVAILABLE" })); return; }
        const ok = verifyKiorlyRequest({ headers: req.headers as Record<string, string>, method: req.method ?? "POST", path: req.url ?? "/", body: b, secret: SECRET }).ok && req.headers[PK] === "ff_kiorly-lab_synthetic";
        const body = JSON.parse(b || "{}");
        seen.push({ path: req.url ?? "", body, ok });
        if (!ok) { res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ code: "HMAC_BAD_SIGNATURE" })); return; }
        if (refuseSafety && body.purpose === "SAFETY_ALERT") { res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ code: "VALIDATION_FAILED" })); return; }
        if (req.headers["idempotency-key"] !== body.idempotencyKey) { res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ code: "IDEMPOTENCY_KEY_MISMATCH" })); return; }
        res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ communicationId: `com_${body.idempotencyKey}`, status: "ACCEPTED", plannedChannels: body.channels ?? ["WHATSAPP"], ...(body.dryRun ? { dryRun: true } : {}) }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    Object.assign(process.env, { KIORLY_COMMS_URL: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, KIORLY_COMMS_PRODUCT_KEY: "ff_kiorly-lab_synthetic", KIORLY_COMMS_REQUEST_SECRET: SECRET, KIORLY_COMMS_CALLBACK_SECRETS: CB });
    t = await bootApp(); lab = await makeLab(t);
    await qcPass(t, lab, lab.instruments.bench, Object.keys(NORMAL));
  });
  after(async () => {
    t.flags.setSnapshot(null);
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    srv.close(); await t.close();
  });
  beforeEach(async () => { seen.length = 0; hubDown = false; refuseSafety = false; t.flags.setSnapshot(null); await setMode(null); });

  const rows = (where: object = {}) => t.prisma.commsOutbox.findMany({ where: { orgId: lab.orgId, ...where }, orderBy: { createdAt: "asc" } });
  const resultReady = (since: Date) => t.prisma.notificationAttempt.findMany({ where: { orgId: lab.orgId, purpose: "RESULT_READY", createdAt: { gte: since } } });

  it("OFF by default (launch-locked): a release notification goes through the existing adapter and nothing is queued for the hub", async () => {
    const since = new Date();
    await releaseOrder(t, lab, await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Hub Off Synthetic", sex: "F", dateOfBirth: "1990-01-01", phone: "+201000006601" } }));
    const a = await resultReady(since);
    assert.equal(a.length, 1); assert.match(a[0]!.providerMessageId ?? "", /^mock_/);
    assert.equal((await rows()).length, 0);
    await hub().tick();
    assert.equal((await rows()).length, 0, "still nothing for this organisation after a dispatch pass");
  });

  it("shadow (flag on, default mode): the legacy send is unchanged and the hub gets a dryRun copy only", async () => {
    flagsOn();
    const since = new Date();
    await releaseOrder(t, lab, await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Hub Shadow Synthetic", sex: "F", dateOfBirth: "1990-01-01", phone: "+201000006602" } }));
    const a = (await resultReady(since))[0]!;
    assert.match(a.providerMessageId ?? "", /^mock_/, "legacy provider still sent");
    const r = (await rows({ idempotencyKey: `shadow.${a.id}` }))[0];
    assert.ok(r, "dryRun copy queued"); assert.equal(r!.dryRun, true);
    await hub().tick();
    const req = seen.find((x) => x.body.idempotencyKey === `shadow.${a.id}`)!;
    assert.equal(req.ok, true); assert.equal(req.body.dryRun, true);
    assert.equal((await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: a.id } })).providerMessageId, a.providerMessageId, "the shadow outcome never touches the legacy attempt");
  });

  it("primary: the hub sends (legacy provider skipped), the request carries no rendered text and no values, signed with the product key; callbacks update the attempt once", async () => {
    flagsOn(); await setMode("primary");
    const since = new Date();
    await releaseOrder(t, lab, await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Hub Primary Synthetic", sex: "F", dateOfBirth: "1990-01-01", phone: "+201000006603" } }));
    const a = (await resultReady(since))[0]!;
    assert.deepEqual([a.status, a.providerMessageId], ["SENT", "hub:queued"], "no legacy provider call");
    const r = (await rows({ idempotencyKey: a.id }))[0]!;
    const body = r.request as any;
    assert.equal(body.purpose, "RESULT_READY"); assert.equal(body.templateKey, "lab.result_ready"); assert.equal(body.consent.basis, "TRANSACTIONAL");
    const tenant = await t.prisma.tenant.findUniqueOrThrow({ where: { id: lab.orgId } });
    assert.deepEqual(body.variables, { org: tenant.name }, "catalogue variables only (contracts 1.33.0)");
    assert.equal(checkTemplateVariables(body.templateKey, body.purpose, body.variables), null, "what the hub itself checks");
    assert.deepEqual([body.deepLink.kind, body.deepLink.ref], ["REPORT", a.relatedId], "internal ids travel in deepLink.ref");
    assert.ok(!("text" in body) && !("body" in body) && !("attemptRef" in body));
    assert.ok(!/Hub Primary Synthetic|GLU|85/.test(JSON.stringify(body.variables ?? {})), "no name, test or value in variables");
    assert.equal(body.recipient.phone, "+201000006603"); assert.match(body.recipient.ref, /^nr_/);
    const st = await hub().tick();
    assert.ok(st.sent >= 1, JSON.stringify(st));
    assert.ok(seen.every((x) => x.ok), "every request verified with the product-key signature");
    assert.equal((await t.prisma.commsOutbox.findUniqueOrThrow({ where: { id: r.id } })).state, "SENT");
    assert.equal((await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: a.id } })).providerMessageId, `hub:com_${a.id}`);
    // signed status callback: delivered once; a replay is a duplicate; a bad signature or a stale timestamp is refused
    const ev = { eventId: `evt_${randomUUID()}`, type: "CommunicationDelivered", occurredAt: new Date().toISOString(), data: { communicationId: `com_${a.id}`, idempotencyKey: a.id, orgId: lab.orgId, purpose: "RESULT_READY", channel: "WHATSAPP", attemptNo: 1, fallbackUsed: false, deliveredAt: new Date().toISOString() } };
    assert.equal((await callback(ev, "wrong-secret")).status, 401);
    assert.equal((await callback(ev, CB, Math.floor(Date.now() / 1000) - 3600)).status, 401);
    const ok = await callback(ev);
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.applied, true);
    assert.equal((await callback(ev)).body.duplicate, true);
    assert.equal((await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: a.id } })).status, "DELIVERED");
    // an opt-out the hub recorded is kept (opaque reference only)
    const oo = { eventId: `evt_${randomUUID()}`, type: "CommunicationOptOutRecorded", occurredAt: new Date().toISOString(), data: { orgId: lab.orgId, market: "EG", recipientRef: body.recipient.ref, channel: "WHATSAPP", scope: "ALL_NON_ESSENTIAL", source: "STOP_KEYWORD", lifted: false, recordedAt: new Date().toISOString() } };
    assert.equal((await callback(oo)).body.applied, true);
    assert.equal(await t.prisma.commsOptOut.count({ where: { orgId: lab.orgId, recipientRef: body.recipient.ref } }), 1);
  });

  it("critical value with the hub DOWN: the alert and dashboard are there at once, escalation runs locally, nothing waits on the hub; a hub failure or no delivery in time is a delivery issue, never an acknowledgement", async () => {
    flagsOn(); await setMode("primary"); hubDown = true;
    const f = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Hub Critical Synthetic", sex: "F", dateOfBirth: "1990-01-01", phone: "+201000006604" } });
    await toProcessing(t, lab, f);
    const o = (await call(t, "GET", `/orders/${f.orderId}`, { token: lab.tokens.TECHNOLOGIST })).body;
    const test = (await call(t, "GET", `/catalogue/tests/${o.items[0].testId}`, { token: lab.tokens.TECHNOLOGIST })).body;
    const started = Date.now();
    const e = await call(t, "POST", "/results", { token: lab.tokens.TECHNOLOGIST, body: { orderItemId: o.items[0].id, analyteId: test.analytes[0].analyteId, instrumentId: lab.instruments.bench, value: 650 } });
    assert.equal(e.status, 201, JSON.stringify(e.body));
    assert.ok(Date.now() - started < 3000, "result entry did not wait on the hub");
    const alert = await t.prisma.criticalAlert.findFirstOrThrow({ where: { orgId: lab.orgId, resultId: e.body.id } });
    assert.ok((await call(t, "GET", "/critical-alerts", { token: lab.tokens.LAB_DIRECTOR })).body.some((x: any) => x.id === alert.id), "on the dashboard");
    const atts = await t.prisma.notificationAttempt.findMany({ where: { orgId: lab.orgId, relatedType: "CriticalAlert", relatedId: alert.id } });
    const external = atts.filter((x) => x.channel === "WHATSAPP" || x.channel === "SMS");
    assert.ok(external.length >= 1 && external.every((x) => x.providerMessageId === "hub:queued"), "queued for the hub, legacy skipped");
    const queued = await rows({ attemptRef: { in: external.map((x) => x.id) } });
    assert.ok(queued.every((r) => r.purpose === "SAFETY_ALERT" && (r.request as any).consent.basis === "SAFETY"));
    for (const q of queued) assert.deepEqual(validateCommunicationRequest(q.request), { valid: true, errors: [] }, "every queued critical request passes the contract the hub enforces (was recipient.kind DOCTOR: refused after the outage)");
    assert.ok(queued.every((q) => (q.request as any).recipient.kind === "EXTERNAL_CLINICIAN"));
    // the hub is down: the dispatcher retries later, never throws, the rows stay PENDING
    const st = await hub().tick();
    assert.equal(st.sent, 0);
    assert.ok((await rows({ attemptRef: { in: external.map((x) => x.id) } })).every((r) => r.state === "PENDING"));
    // the local escalation ladder runs regardless
    await t.critical.sweep(new Date(Date.now() + 24 * 3_600_000), { orgId: lab.orgId });
    const after1 = await t.prisma.criticalAlert.findUniqueOrThrow({ where: { id: alert.id } });
    assert.equal(after1.status, "ESCALATED"); assert.equal(after1.acknowledgedAt, null);
    // CommunicationFailed for the doctor's request = not delivered: attempt FAILED and a delivery issue, the alert stays unacknowledged
    const wa = external[0]!;
    const failed = { eventId: `evt_${randomUUID()}`, type: "CommunicationFailed", occurredAt: new Date().toISOString(), data: { communicationId: `com_${wa.id}`, idempotencyKey: wa.id, orgId: lab.orgId, purpose: "SAFETY_ALERT", failureCode: "ALL_CHANNELS_FAILED", channelsTried: ["WHATSAPP"], lastChannel: "WHATSAPP", resubmittable: false, deadDeviceRefs: [], failedAt: new Date().toISOString() } };
    assert.equal((await callback(failed)).body.applied, true);
    assert.equal((await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: wa.id } })).status, "FAILED");
    assert.ok(await t.prisma.criticalDeliveryIssue.findFirst({ where: { orgId: lab.orgId, alertId: alert.id, attemptId: wa.id } }), "existing delivery-issue path");
    assert.equal((await t.prisma.criticalAlert.findUniqueOrThrow({ where: { id: alert.id } })).acknowledgedAt, null, "never treated as acknowledged");
    // no delivery in time: the other hub-routed critical attempts become FAILED at the safety timeout and get issues too
    await t.app.get(OnCallService).scanFailedDeliveries(lab.orgId, new Date(Date.now() + 20 * 60_000));
    for (const x of external.slice(1)) assert.equal((await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: x.id } })).error, "HUB_NOT_DELIVERED_IN_TIME");
  });

  it("a hub REFUSAL of a critical request (final, not retried) raises the delivery issue at once, in the same dispatch pass; never an acknowledgement", async () => {
    flagsOn(); await setMode("primary"); refuseSafety = true;
    const f = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Hub Refused Synthetic", sex: "F", dateOfBirth: "1990-01-01", phone: "+201000006605" } });
    await toProcessing(t, lab, f);
    const o = (await call(t, "GET", `/orders/${f.orderId}`, { token: lab.tokens.TECHNOLOGIST })).body;
    const test = (await call(t, "GET", `/catalogue/tests/${o.items[0].testId}`, { token: lab.tokens.TECHNOLOGIST })).body;
    const e = await call(t, "POST", "/results", { token: lab.tokens.TECHNOLOGIST, body: { orderItemId: o.items[0].id, analyteId: test.analytes[0].analyteId, instrumentId: lab.instruments.bench, value: 650 } });
    assert.equal(e.status, 201, JSON.stringify(e.body));
    const alert = await t.prisma.criticalAlert.findFirstOrThrow({ where: { orgId: lab.orgId, resultId: e.body.id } });
    await hub().tick();
    const atts = await t.prisma.notificationAttempt.findMany({ where: { orgId: lab.orgId, relatedType: "CriticalAlert", relatedId: alert.id, channel: { in: ["WHATSAPP", "SMS"] } } });
    assert.ok(atts.length >= 1 && atts.every((a) => a.status === "FAILED" && a.error === "HUB_VALIDATION_FAILED"), JSON.stringify(atts.map((a) => [a.status, a.error])));
    const issues = await t.prisma.criticalDeliveryIssue.findMany({ where: { orgId: lab.orgId, alertId: alert.id } });
    assert.ok(issues.length >= 1, "issue raised in the same pass, without waiting for the timed scan");
    assert.equal((await t.prisma.criticalAlert.findUniqueOrThrow({ where: { id: alert.id } })).acknowledgedAt, null);
  });

  it("recipient.ref is always opaque: an on-call contact reached by SMS is never identified by its phone (the hub stores and echoes ref)", async () => {
    flagsOn(); await setMode("primary");
    const c = await call(t, "POST", "/critical/on-call", { token: lab.tokens.OWNER, body: { name: "On-call Synthetic", roleLabel: "Night cover", phone: "+201000006699", channels: ["SMS"], level: 0 } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const f = await makeOrder(t, lab, ["GLU"], { patient: { fullName: "Hub Ref Synthetic", sex: "F", dateOfBirth: "1990-01-01", phone: "+201000006606" } });
    await toProcessing(t, lab, f);
    const o = (await call(t, "GET", `/orders/${f.orderId}`, { token: lab.tokens.TECHNOLOGIST })).body;
    const test = (await call(t, "GET", `/catalogue/tests/${o.items[0].testId}`, { token: lab.tokens.TECHNOLOGIST })).body;
    const e = await call(t, "POST", "/results", { token: lab.tokens.TECHNOLOGIST, body: { orderItemId: o.items[0].id, analyteId: test.analytes[0].analyteId, instrumentId: lab.instruments.bench, value: 650 } });
    assert.equal(e.status, 201);
    const alert = await t.prisma.criticalAlert.findFirstOrThrow({ where: { orgId: lab.orgId, resultId: e.body.id } });
    const atts = await t.prisma.notificationAttempt.findMany({ where: { orgId: lab.orgId, relatedType: "CriticalAlert", relatedId: alert.id } });
    const onCall = atts.find((a) => a.recipientRef === "+201000006699");
    assert.ok(onCall, "the on-call contact was messaged");
    const req = (await rows({ attemptRef: onCall!.id }))[0]!.request as any;
    assert.equal(req.recipient.phone, "+201000006699", "the phone travels only as the contact point");
    assert.equal(req.recipient.kind, "STAFF");
    assert.ok(!req.recipient.ref.includes("6699") && !/^\+?\d{6,}$/.test(req.recipient.ref) && !req.recipient.ref.includes("@"), `opaque ref, got ${req.recipient.ref}`);
    for (const r of await rows()) { const ref = (r.request as any)?.recipient?.ref; if (ref) assert.ok(!/^\+?\d{6,}$/.test(ref) && !ref.includes("@"), `no contact point as ref: ${ref}`); }
  });

  it("staff push in primary: the in-app inbox row is written locally, device delivery is a hub request with the devices, no gateway call", async () => {
    flagsOn(); await setMode("primary");
    const dev = await t.prisma.mobileDevice.create({ data: { orgId: lab.orgId, staffId: lab.staff.LAB_DIRECTOR.id, deviceId: randomUUID(), platform: "ios", name: "Synthetic phone", tokenHash: "x".repeat(64), pushToken: "ExponentPushToken[synthetic-001]" } });
    const row = await t.app.get(MobilePushService).send({ orgId: lab.orgId, staffId: lab.staff.LAB_DIRECTOR.id, templateId: "CRITICAL_ALERT", params: { orderNumber: "ORD-SYN-1" } });
    assert.ok(await t.prisma.mobilePush.findUnique({ where: { id: row.id } }), "local inbox row");
    const r = (await rows({ idempotencyKey: `push.${row.id}` }))[0]!;
    assert.ok(r, "hub request queued");
    const body = r.request as any;
    assert.deepEqual([body.purpose, body.templateKey, body.recipient.kind, body.recipient.push[0].deviceRef], ["SAFETY_ALERT", "lab.safety_alert", "STAFF", dev.id]);
    assert.deepEqual(Object.keys(body.variables), ["org"]); assert.deepEqual(body.deepLink, { kind: "ALERT", ref: row.id });
    assert.ok(!JSON.stringify(body).includes("ORD-SYN-1"), "the order number is not a catalogue variable and is not sent");
  });

  it("retention: 7 days after a row is final, request.recipient and request.variables are cleared; pending and recent rows keep them", async () => {
    const mk = (key: string, state: string, ageDays: number) => t.prisma.commsOutbox.create({ data: { id: randomUUID(), orgId: lab.orgId, idempotencyKey: key, purpose: "RESULT_READY", state, expiresAt: new Date(Date.now() + 86_400_000), request: { idempotencyKey: key, orgId: lab.orgId, purpose: "RESULT_READY", templateKey: "lab.result_ready", recipient: { ref: "nr_x", kind: "PATIENT", phone: "+201000006699" }, variables: { orderNumber: "ORD-SYN-9" }, consent: { basis: "TRANSACTIONAL" } }, updatedAt: new Date(Date.now() - ageDays * 86_400_000) } });
    const p = Date.now().toString(36);
    const old = await Promise.all(["SENT", "FAILED", "EXPIRED"].map((s) => mk(`ret.${p}.${s}`, s, 8)));
    const recent = await mk(`ret.${p}.recent`, "SENT", 6);
    const pending = await mk(`ret.${p}.pending`, "PENDING", 30);
    const n = await hub().purgeFinalRecipients();
    assert.ok(n >= 3, `purged ${n}`);
    for (const r of old) {
      const req = (await t.prisma.commsOutbox.findUniqueOrThrow({ where: { id: r.id } })).request as any;
      assert.equal(req.recipient, null); assert.equal(req.variables, null);
      assert.equal(req.templateKey, "lab.result_ready", "the rest of the record stays for audit");
      assert.ok(!JSON.stringify(req).includes("+201000006699"));
    }
    for (const r of [recent, pending]) assert.equal(((await t.prisma.commsOutbox.findUniqueOrThrow({ where: { id: r.id } })).request as any).recipient.phone, "+201000006699");
    assert.equal(await hub().purgeFinalRecipients(), 0, "idempotent: nothing left to clear");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { action: "comms.retention_purge" } }));
  });

  it("template catalogue (contracts 1.33.0): every Lab purpose maps to the ONE catalogue key and passes the hub's variable check; the old per-purpose and push keys were unknown to the hub", () => {
    const purposes = ["REPORT_EXPORT", "CONVERSATION", "CRITICAL_ALERT", "CRITICAL_ESCALATION", "RESULT_READY", "REPORT_CORRECTED", "COLLECTION_REMINDER", "RECOLLECTION", "REPORT_OTP", "SLA_ALERT", "SAFETY_ALERT"] as const;
    const keys = new Set<string>();
    for (const p of purposes) {
      const req = CommsHubService.toRequest({ orgId: "org_x", orgName: "Synthetic Lab", idempotencyKey: `cat.${p}.0001`, purpose: p as never, channel: p === "REPORT_EXPORT" ? "EMAIL" : "WHATSAPP", recipientRef: p === "REPORT_EXPORT" ? "ops@synthetic.test" : "+201000006690", recipientKind: "PATIENT", deepLink: { kind: "NONE" } });
      if (p === "CONVERSATION") { assert.equal(req, null, "ops-registered CONVERSATIONAL_REPLY has no catalogue template: stays on the existing sender"); continue; }
      assert.ok(req, p);
      assert.equal(req!.templateKey, templateKeyFor("kiorly-lab", req!.purpose), p);
      assert.equal(checkTemplateVariables(req!.templateKey, req!.purpose, req!.variables), null, p);
      keys.add(req!.templateKey);
    }
    assert.deepEqual([...keys].sort(), ["lab.account_security", "lab.order_update", "lab.report_delivery", "lab.result_ready", "lab.safety_alert", "lab.staff_alert"]);
    for (const old of ["lab.critical_alert", "lab.report_corrected", "lab.push_critical_alert", "lab.sla_alert"]) assert.equal(checkTemplateVariables(old, "SAFETY_ALERT", { org: "x" })?.code, "TEMPLATE_UNKNOWN", old);
  });

  it("primary: a conversation reply (no catalogue template) still goes through the existing sender", async () => {
    flagsOn(); await setMode("primary");
    const r = await t.app.get(MessagingAdapter).send({ orgId: lab.orgId, channel: "WHATSAPP", purpose: "CONVERSATION", recipientRef: "+201000006691", templateId: "TODO_NEEDS_HUMAN_CONVERSATION", params: { orderNumber: "ORD-SYN-2" } });
    const a = await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: r.id } });
    assert.match(a.providerMessageId ?? "", /^mock_/);
    assert.equal((await rows({ attemptRef: r.id })).length, 0);
  });

  it("a standalone lab never uses the hub even with the flag on", async () => {
    const sa = await makeLab(t);
    await t.prisma.tenant.update({ where: { id: sa.orgId }, data: { integrationMode: "STANDALONE" } });
    flagsOn();
    assert.equal(await hub().mode(sa.orgId), "off");
    assert.equal(await hub().mode(lab.orgId), "shadow");
  });

  it("callbacks are refused when no callback secret is configured", async () => {
    const prev = process.env.KIORLY_COMMS_CALLBACK_SECRETS;
    delete process.env.KIORLY_COMMS_CALLBACK_SECRETS;
    try {
      const r = await callback({ eventId: `evt_${randomUUID()}`, type: "CommunicationRead", occurredAt: new Date().toISOString(), data: { orgId: lab.orgId } });
      assert.equal(r.status, 401);
    } finally { process.env.KIORLY_COMMS_CALLBACK_SECRETS = prev; }
  });
});
