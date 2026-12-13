import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { providers } from "@kiorly/engines";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { ProviderPortsService } from "../src/provider-ports/provider-ports.service";

/** Per-organisation provider settings on the engine's provider_settings store: owner and lab director only, secret references only, a move to LIVE needs a reason and a second person, the env switch is the kill switch and ceiling. */
describe("per-organisation provider settings", () => {
  let t: TestApp; let a: Lab; let b: Lab;
  const svc = () => t.app.get(ProviderPortsService);
  const put = (lab: Lab, role: keyof Lab["tokens"], family: string, body: object) => call(t, "PUT", `/providers/${family}`, { token: lab.tokens[role], body });
  const list = (lab: Lab, role: keyof Lab["tokens"] = "OWNER") => call(t, "GET", "/providers", { token: lab.tokens[role] });
  const row = (lab: Lab, family = "bank_feed") => t.prisma.providerSetting.findUnique({ where: { orgId_family: { orgId: lab.orgId, family } } });
  const pull = (lab: Lab, body: object = {}) => call(t, "POST", "/reconciliation/feed/pull", { token: lab.tokens.FINANCE, body: { accountRef: "ACC-9", from: "2026-12-01", to: "2026-12-02", ...body } });
  const refs = { baseUrl: "env:TEST_BANK_BASE", accessToken: "env:TEST_BANK_TOKEN", consentId: "env:TEST_BANK_CONSENT" };

  before(async () => { t = await bootApp(); a = await makeLab(t); b = await makeLab(t); process.env.TEST_BANK_BASE = "https://bank.example"; process.env.TEST_BANK_TOKEN = "tok"; process.env.TEST_BANK_CONSENT = "c1"; });
  after(async () => { await t.close(); });
  afterEach(() => { delete process.env.LAB_PROVIDER_BANK_FEED; svc().reset(); });

  it("default: nothing is saved, every family reads OFF, and only the owner and the lab director may even look", async () => {
    const l = (await list(a)).body;
    assert.deepEqual(l.families.map((f: any) => f.family).sort(), ["bank_feed", "lab_analyser", "malware_scan", "push"]);
    assert.ok(l.families.every((f: any) => f.enabled === false && f.effective === "off" && f.mode === "simulated" && f.realProviderVerified === false && f.pendingRequest === null));
    assert.equal(await t.prisma.providerSetting.count({ where: { orgId: a.orgId } }), 0, "reading writes nothing");
    assert.equal((await list(a, "LAB_DIRECTOR")).status, 200);
    for (const role of ["SUPERVISOR", "BRANCH_MANAGER", "FINANCE", "AUTHORIZED_SIGNATORY", "RECEPTION", "TECHNOLOGIST"] as const) {
      assert.equal((await list(a, role)).status, 403, role);
      assert.equal((await put(a, role, "bank_feed", { mode: "simulated" })).status, 403, role);
    }
  });

  it("validation: known families only, a real mode, an adapter the family has, secrets only as env: references", async () => {
    assert.equal((await put(a, "OWNER", "made_up", { mode: "simulated" })).status, 404);
    assert.equal((await put(a, "OWNER", "bank_feed", { mode: "turbo" })).status, 400);
    assert.equal((await put(a, "OWNER", "bank_feed", { mode: "sandbox" })).status, 400, "sandbox needs an adapter");
    assert.equal((await put(a, "OWNER", "bank_feed", { mode: "sandbox", adapter: "nope", settings: refs })).status, 400, "unknown adapter");
    const leaked = await put(a, "OWNER", "bank_feed", { mode: "sandbox", adapter: "berlin_group", settings: { ...refs, accessToken: "plain-secret-value" } });
    assert.equal(leaked.status, 400); assert.ok(JSON.stringify(leaked.body).includes("references"));
    assert.equal(await row(a), null, "nothing was stored");
  });

  it("simulated and sandbox are saved at once and audited; an env switch OFF still wins; a ceiling below the saved mode blocks instead of falling back", async () => {
    assert.equal((await put(a, "OWNER", "bank_feed", { mode: "simulated" })).status, 200);
    const sb = await put(a, "LAB_DIRECTOR", "bank_feed", { mode: "sandbox", adapter: "berlin_group", settings: refs });
    assert.deepEqual([sb.status, sb.body.mode, sb.body.adapter], [200, "sandbox", "berlin_group"]);
    const r = await row(a); assert.deepEqual([r?.mode, r?.adapter, r?.settings], ["sandbox", "berlin_group", refs]);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: a.orgId, action: "providers.settings_changed", entityId: `${a.orgId}/bank_feed` } }));
    // env switch off (unset): the saved sandbox choice never runs
    assert.equal((await list(a)).body.families.find((f: any) => f.family === "bank_feed").effective, "off");
    assert.equal((await pull(a)).status, 403);
    assert.equal(await (svc() as any).host.enabled("bank_feed", a.orgId), false, "the engine host itself sees the family as OFF while the env switch is off, whatever the organisation saved");
    // env ceiling simulated < saved sandbox: blocked, and the simulated fixture is NOT used instead
    process.env.LAB_PROVIDER_BANK_FEED = "simulated";
    assert.equal((await list(a)).body.families.find((f: any) => f.family === "bank_feed").effective, "blocked");
    const blocked = await pull(a); assert.equal(blocked.status, 503); assert.equal(blocked.body.code, "NOT_CONFIGURED");
    // ceiling sandbox: the sandbox adapter runs (recorded exchange) and its answer is stamped SANDBOX, never imported
    process.env.LAB_PROVIDER_BANK_FEED = "sandbox";
    svc().useTestHost({ environment: "test", http: new providers.FixtureTransport([{ url: "/v1/accounts/ACC-9/transactions", times: 3, reply: { json: { transactions: { booked: [{ transactionId: "s1", bookingDate: "2026-12-01", transactionAmount: { amount: "10.00", currency: "EGP" } }] } } } }]).transport });
    const sbx = await pull(a); assert.equal(sbx.status, 201, JSON.stringify(sbx.body)); assert.deepEqual([sbx.body.provenance, sbx.body.imported], ["SANDBOX", false]);
    assert.equal((await pull(a, { import: true })).status, 409);
  });

  it("a move to LIVE needs a reason and a second person: the live row appears only after a different owner or director approves, and the requester never can", async () => {
    const noReason = await put(a, "OWNER", "bank_feed", { mode: "live", adapter: "berlin_group", settings: refs });
    assert.equal(noReason.status, 400); assert.equal(noReason.body.code, "REASON_REQUIRED");
    assert.equal((await put(a, "OWNER", "bank_feed", { mode: "live", adapter: "berlin_group", settings: refs, reason: "too short" })).status, 400);
    const req = await put(a, "OWNER", "bank_feed", { mode: "live", adapter: "berlin_group", settings: refs, reason: "Bank consent signed 1 Dec, go-live for reconciliation" });
    assert.equal(req.status, 200); assert.equal(req.body.pendingApproval, true);
    assert.equal((await row(a))?.mode, "sandbox", "the live choice is not applied by a request");
    assert.equal((await put(a, "LAB_DIRECTOR", "bank_feed", { mode: "live", adapter: "berlin_group", settings: refs, reason: "A second request while one waits" })).body.code, "REQUEST_PENDING");
    const self = await call(t, "POST", `/providers/bank_feed/requests/${req.body.requestId}/approve`, { token: a.tokens.OWNER });
    assert.equal(self.status, 403); assert.equal(self.body.code, "REQUESTER_CANNOT_APPROVE");
    assert.equal((await call(t, "POST", `/providers/bank_feed/requests/${req.body.requestId}/approve`, { token: a.tokens.FINANCE })).status, 403, "no permission");
    assert.equal((await call(t, "POST", `/providers/bank_feed/requests/${req.body.requestId}/approve`, { token: b.tokens.LAB_DIRECTOR })).status, 404, "another organisation cannot see it");
    const ok = await call(t, "POST", `/providers/bank_feed/requests/${req.body.requestId}/approve`, { token: a.tokens.LAB_DIRECTOR });
    assert.deepEqual([ok.status, ok.body.mode, ok.body.state], [201, "live", "APPROVED"]);
    const r = await row(a); assert.deepEqual([r?.mode, r?.adapter, r?.updatedBy], ["live", "berlin_group", a.staff.OWNER.id]);
    assert.equal((await call(t, "POST", `/providers/bank_feed/requests/${req.body.requestId}/approve`, { token: a.tokens.LAB_DIRECTOR })).status, 409, "decided once");
    const au = await t.prisma.auditLog.findMany({ where: { orgId: a.orgId, action: { in: ["providers.live_requested", "providers.live_approved"] } } });
    assert.equal(au.length, 2); assert.ok(!JSON.stringify(au.map((x) => x.meta)).includes("Bank consent"), "the reason stays in the request, not in the audit meta");
    // end to end: env ceiling live + a prod runtime on recorded exchanges: LIVE answer, imported through the CSV path
    process.env.LAB_PROVIDER_BANK_FEED = "live";
    svc().useTestHost({ environment: "prod", http: new providers.FixtureTransport([{ url: "/v1/accounts/ACC-9/transactions", times: 3, reply: { json: { transactions: { booked: [{ transactionId: "L1", bookingDate: "2026-12-01", transactionAmount: { amount: "75.25", currency: "EGP" }, remittanceInformationUnstructured: "INV-5" }] } } } }]).transport });
    const live = await pull(a, { import: true }); assert.equal(live.status, 201, JSON.stringify(live.body)); assert.deepEqual([live.body.provenance, live.body.imported, live.body.statement.lines], ["LIVE", true, 1]);
    // a ceiling below live blocks it again: no fallback to sandbox or simulated
    process.env.LAB_PROVIDER_BANK_FEED = "sandbox";
    assert.equal((await pull(a)).status, 503);
  });

  it("reject leaves the settings alone; leaving live (back to simulated) is immediate", async () => {
    await t.prisma.providerSetting.deleteMany({ where: { orgId: a.orgId } });
    const req = await put(a, "LAB_DIRECTOR", "push", { mode: "live", adapter: "fcm", settings: { serviceAccountJson: "env:TEST_FCM_SA" }, reason: "Production push credentials issued, enabling for the staff app" });
    assert.equal(req.body.pendingApproval, true);
    assert.equal((await call(t, "POST", `/providers/push/requests/${req.body.requestId}/reject`, { token: a.tokens.OWNER })).body.state, "REJECTED");
    assert.equal(await row(a, "push"), null);
    assert.equal((await call(t, "POST", `/providers/push/requests/${req.body.requestId}/approve`, { token: a.tokens.OWNER })).status, 409, "a rejected request cannot be approved");
    await t.prisma.providerSetting.create({ data: { orgId: a.orgId, family: "push", mode: "live", adapter: "fcm", settings: { serviceAccountJson: "env:TEST_FCM_SA" }, updatedBy: "test" } });
    assert.equal((await put(a, "OWNER", "push", { mode: "simulated" })).status, 200);
    assert.equal((await row(a, "push"))?.mode, "simulated");
    assert.equal((await call(t, "GET", "/providers/requests?state=PENDING", { token: a.tokens.OWNER })).body.length, 0);
  });

  it("tenant isolation: another organisation's settings, requests and effective state are its own; nothing here touches the first", async () => {
    await t.prisma.providerSetting.deleteMany({ where: { orgId: { in: [a.orgId, b.orgId] } } });
    await put(a, "OWNER", "bank_feed", { mode: "sandbox", adapter: "berlin_group", settings: refs });
    const lb = (await list(b)).body.families.find((f: any) => f.family === "bank_feed");
    assert.deepEqual([lb.mode, lb.adapter, lb.settings], ["simulated", "", {}]);
    await put(b, "OWNER", "bank_feed", { mode: "simulated" });
    assert.equal((await row(a))?.mode, "sandbox");
    assert.equal(await t.prisma.providerSetting.count({ where: { orgId: b.orgId } }), 1);
    assert.equal((await call(t, "GET", "/providers/requests", { token: b.tokens.OWNER })).body.length, 0);
    for (const s of await t.prisma.providerSetting.findMany({ where: { orgId: a.orgId } })) for (const v of Object.values(s.settings as Record<string, string>)) assert.match(v, /^env:[A-Z0-9_]+$/, "only references are stored");
  });
});
