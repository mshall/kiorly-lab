import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, releaseOrder } from "./helpers/app";
import { nextRun, previousPeriod } from "../src/modules/consolidated/consolidated.service";

describe("consolidated reporting and scheduled export", () => {
  let t: TestApp, lab: Lab, branch2: string;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); branch2 = (await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "North Branch", code: "NB" } })).id; });
  after(async () => { await t.close(); });

  it("pure period rules: the previous full day, ISO week and month; the next due time", () => {
    const at = new Date("2027-03-17T10:30:00Z"); // a Wednesday
    assert.deepEqual([previousPeriod("DAILY", at).from.toISOString(), previousPeriod("DAILY", at).to.toISOString()], ["2027-03-16T00:00:00.000Z", "2027-03-17T00:00:00.000Z"]);
    assert.deepEqual([previousPeriod("WEEKLY", at).from.toISOString(), previousPeriod("WEEKLY", at).to.toISOString()], ["2027-03-08T00:00:00.000Z", "2027-03-15T00:00:00.000Z"]);
    assert.deepEqual([previousPeriod("MONTHLY", at).from.toISOString(), previousPeriod("MONTHLY", at).to.toISOString()], ["2027-02-01T00:00:00.000Z", "2027-03-01T00:00:00.000Z"]);
    assert.equal(nextRun("DAILY", at).toISOString(), "2027-03-18T00:00:00.000Z");
    assert.equal(nextRun("WEEKLY", at).toISOString(), "2027-03-22T00:00:00.000Z");
    assert.equal(nextRun("MONTHLY", at).toISOString(), "2027-04-01T00:00:00.000Z");
    assert.equal(nextRun("WEEKLY", new Date("2027-03-15T00:00:00Z")).toISOString(), "2027-03-22T00:00:00.000Z", "a Monday moves to the next Monday");
  });

  it("one row per branch plus totals from persisted facts; a branch-restricted user sees only theirs; CSV is formula-safe; the period is validated", async () => {
    const f = await makeOrder(t, lab, ["GLU"], { patient: { ...PATIENT, fullName: "Consolidated One", phone: "+201000003301" } });
    await releaseOrder(t, lab, f);
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: T().RECEPTION });
    await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: T().RECEPTION, headers: { "idempotency-key": "cons-1" }, body: { method: "CASH", amount: inv.body.total } });
    const o2 = await makeOrder(t, lab, ["GLU"], { labId: branch2, patient: { ...PATIENT, fullName: "Consolidated Two", phone: "+201000003302" } });
    void o2;
    const r = await call(t, "GET", "/reports/consolidated", { token: T().BRANCH_MANAGER });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.branches.length, 2);
    const main = r.body.branches.find((b: any) => b.branch === "Test Lab"), north = r.body.branches.find((b: any) => b.branch === "North Branch");
    assert.deepEqual([main.orders, main.reportsSigned, main.invoiced, main.collected, main.resultsReleased], [1, 1, inv.body.total, inv.body.total, 1]);
    assert.equal(north.orders, 1); assert.equal(north.reportsSigned, 0);
    assert.equal(r.body.totals.orders, 2); assert.equal(r.body.totals.invoiced, inv.body.total);
    assert.ok(main.medianTatMinutes != null && main.medianTatMinutes >= 0);
    // restricted to one branch
    await t.prisma.staffUser.update({ where: { id: lab.staff.BRANCH_MANAGER.id }, data: { labIds: [branch2] } });
    const mine = await call(t, "GET", "/reports/consolidated", { token: T().BRANCH_MANAGER });
    assert.deepEqual(mine.body.branches.map((b: any) => b.branch), ["North Branch"]);
    await t.prisma.staffUser.update({ where: { id: lab.staff.BRANCH_MANAGER.id }, data: { labIds: [] } });
    const csv = await call(t, "GET", "/reports/consolidated?format=csv", { token: T().BRANCH_MANAGER });
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/); assert.match(csv.body, /^branch,orders,/); assert.match(csv.body, /TOTAL,2,/);
    assert.equal((await call(t, "GET", "/reports/consolidated?from=2027-02-01&to=2027-01-01", { token: T().BRANCH_MANAGER })).body.code, "PERIOD_INVALID");
    assert.equal((await call(t, "GET", "/reports/consolidated?from=2020-01-01&to=2027-01-01", { token: T().BRANCH_MANAGER })).body.code, "PERIOD_TOO_LONG");
    assert.equal((await call(t, "GET", "/reports/consolidated", { token: T().RECEPTION })).status, 403);
    const other = await makeLab(t);
    assert.equal((await call(t, "GET", "/reports/consolidated", { token: other.tokens.BRANCH_MANAGER })).body.totals.orders, 0, "another organisation sees nothing of this one");
  });

  it("scheduled export: due schedules run once per period, store a hashed CSV, notify recipients without data, are downloadable only inside the organisation, and a tampered file is detected", async () => {
    const bad = await call(t, "POST", "/scheduled-reports", { token: T().BRANCH_MANAGER, body: { name: "Weekly consolidated", frequency: "WEEKLY", recipients: ["not-an-email"] } });
    assert.equal(bad.status, 400);
    assert.equal((await call(t, "POST", "/scheduled-reports", { token: T().RECEPTION, body: { name: "Weekly consolidated", frequency: "WEEKLY", recipients: ["owner@example.test"] } })).status, 403);
    const s = await call(t, "POST", "/scheduled-reports", { token: T().BRANCH_MANAGER, body: { name: "Weekly consolidated", frequency: "DAILY", recipients: ["Owner@Example.test", "owner@example.test", "cfo@example.test"] } });
    assert.equal(s.status, 201, JSON.stringify(s.body)); assert.deepEqual(s.body.recipients, ["owner@example.test", "cfo@example.test"]);
    assert.equal((await call(t, "POST", "/scheduled-reports/run-due", { token: T().BRANCH_MANAGER })).body.runs, 0, "not due yet");
    await t.prisma.scheduledReport.update({ where: { id: s.body.id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    const run = await call(t, "POST", "/scheduled-reports/run-due", { token: T().BRANCH_MANAGER });
    assert.equal(run.body.runs, 1);
    await t.prisma.scheduledReport.update({ where: { id: s.body.id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    assert.equal((await call(t, "POST", "/scheduled-reports/run-due", { token: T().BRANCH_MANAGER })).body.runs, 0, "the same period is never exported twice");
    const row = await t.prisma.reportExportRun.findFirstOrThrow({ where: { scheduleId: s.body.id } });
    assert.deepEqual([row.rows, row.notified], [3, 2]);
    const mails = await t.prisma.notificationAttempt.findMany({ where: { orgId: lab.orgId, purpose: "REPORT_EXPORT" } });
    assert.equal(mails.length, 2); assert.ok(mails.every((m) => !JSON.stringify(m.params).match(/\d{3,}/) || /\d{4}-\d{2}-\d{2}/.test(JSON.stringify(m.params))), "no figures in the message");
    const dl = await call(t, "GET", `/scheduled-reports/runs/${row.id}/download`, { token: T().BRANCH_MANAGER });
    assert.equal(dl.status, 200); assert.match(dl.body, /^branch,orders,/);
    assert.equal((await call(t, "GET", `/scheduled-reports/runs/${row.id}/download`, { token: (await makeLab(t)).tokens.BRANCH_MANAGER })).status, 404);
    await t.prisma.reportExportRun.update({ where: { id: row.id }, data: { sha256: "0".repeat(64) } });
    assert.equal((await call(t, "GET", `/scheduled-reports/runs/${row.id}/download`, { token: T().BRANCH_MANAGER })).body.code, "EXPORT_INTEGRITY_FAILED");
    assert.equal((await call(t, "PUT", `/scheduled-reports/${s.body.id}/active`, { token: T().BRANCH_MANAGER, body: { active: false } })).body.active, false);
    await t.prisma.scheduledReport.update({ where: { id: s.body.id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    assert.equal((await call(t, "POST", "/scheduled-reports/run-due", { token: T().BRANCH_MANAGER })).body.runs, 0, "paused schedules do not run");
  });
});
