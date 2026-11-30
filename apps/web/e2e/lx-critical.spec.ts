import { expect, test } from "@playwright/test";
import { axe, bench, layoutMatrix, newOrder, open, post, resultFor, seedLab, type Lab } from "./lx-helpers";

/** Critical results fallback screens (on-call contacts, outage procedure, manual escalation, delivery problems), private stack, synthetic data. */
let lab: Lab, benchId: string;
test.beforeAll(async ({ request }) => {
  lab = await seedLab(request, "crit");
  benchId = await bench(request, lab);
  const o = await newOrder(request, lab, "Critical Synthetic", "+201000009101");
  await resultFor(request, lab, o.id, benchId, 650, { process: true }); // glucose 650: opens a critical alert
});

test("on-call contacts: validation, create, deactivate; read-only roles cannot add one and a receptionist is turned away", async ({ page }) => {
  await open(page, lab.tok.dir!, "/critical-fallback");
  await expect(page.getByTestId("outage-banner")).toHaveCount(0);
  await expect(page.getByText(/which cannot be switched off/)).toBeVisible();
  await page.getByRole("tab", { name: "On-call contacts" }).click();
  await expect(page.getByText("No on-call contacts yet")).toBeVisible();
  await page.getByRole("button", { name: "Add contact" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("SMS").uncheck();
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByText("Choose at least one channel.")).toBeVisible();
  await dlg.getByLabel("SMS").check();
  await dlg.getByLabel("Name").fill("Dr On Call Synthetic"); await dlg.getByLabel("Role").fill("Pathologist"); await dlg.getByLabel("Phone").fill("+201000004401");
  await dlg.getByRole("button", { name: "Save" }).click();
  const row = page.getByTestId("oncall-row").first();
  await expect(row).toContainText("Dr On Call Synthetic");
  await expect(row).toContainText("First contact");
  await expect(row.getByText("On", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Deactivate" }).click();
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  await open(page, lab.tok.tech!, "/critical-fallback"); // can read, cannot configure
  await page.getByRole("tab", { name: "On-call contacts" }).click();
  await expect(page.getByTestId("oncall-row")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add contact" })).toHaveCount(0);
  await open(page, lab.tok.rec!, "/critical-fallback"); // no critical.read at all: the page says so instead of failing
  await expect(page.getByTestId("route-denied")).toBeVisible();
});

test("outage: declaring shows the procedure on this page; closing needs a summary; the history keeps it", async ({ page }) => {
  await open(page, lab.tok.tech!, "/critical-fallback");
  await page.getByRole("button", { name: "Declare an outage" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Declare an outage" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Kind").selectOption("MESSAGING_PROVIDER");
  await dlg.getByLabel("Procedure").fill("Phone the on-call pathologist, then the director, and write down the time.");
  await dlg.getByRole("button", { name: "Declare an outage" }).click();
  const banner = page.getByTestId("outage-banner");
  await expect(banner).toContainText("Outage in progress: Messaging provider down");
  await expect(banner).toContainText("Phone the on-call pathologist");
  await axe(page, "outage-banner");
  await page.goto("/critical");
  await expect(page.getByTestId("outage-banner-alerts")).toContainText("Phone the on-call pathologist"); // staff on the alerts screen see the procedure too
  await page.goto("/critical-fallback");
  await page.reload();
  await expect(page.getByTestId("outage-banner")).toBeVisible(); // survives a reload: it is server state
  await page.getByRole("button", { name: "Close outage" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Close outage" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Summary of what happened").fill("Provider restored after 20 minutes; two alerts were phoned.");
  await dlg.getByRole("button", { name: "Close outage" }).click();
  await expect(page.getByTestId("outage-banner")).toHaveCount(0);
  await expect(page.getByTestId("outage-row")).toContainText("Provider restored");
});

test("manual escalation is recorded on a critical alert and shown in its history; escalate-now asks for confirmation", async ({ page }) => {
  await open(page, lab.tok.dir!, "/critical-fallback");
  await page.getByRole("tab", { name: "Manual escalation" }).click();
  const row = page.getByTestId("manual-alert-row").first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Record manual escalation" }).click();
  let dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("None yet.");
  await dlg.getByLabel("How").selectOption("PHONE_CALL"); await dlg.getByLabel("Outcome").selectOption("REACHED");
  await dlg.getByLabel("Note").fill("Phoned Dr Synthetic, acknowledged verbally");
  await dlg.getByRole("button", { name: "Save" }).click();
  await row.getByRole("button", { name: "Record manual escalation" }).click();
  await expect(page.getByRole("dialog")).toContainText("Phone call");
  await expect(page.getByRole("dialog")).toContainText("Phoned Dr Synthetic");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await row.getByRole("button", { name: "Escalate now" }).click();
  dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("moves to the next level immediately");
  await dlg.getByRole("button", { name: "Cancel" }).click();
});

test("delivery problems tab shows an empty state with no failures", async ({ page }) => {
  await open(page, lab.tok.tech!, "/critical-fallback");
  await page.getByRole("tab", { name: "Delivery problems" }).click();
  await expect(page.getByText("No delivery problems.")).toBeVisible();
});

test("layout: EN and AR, light and dark, 360 and 1280 px, axe clean, no horizontal scroll", async ({ page }) => {
  test.setTimeout(300_000);
  await post(page.request, "/critical/on-call", lab.tok.dir!, { name: "Layout Contact", roleLabel: "Director", phone: "+201000004402", channels: ["SMS", "WHATSAPP"], level: 1, daysOfWeek: [0, 1, 2], startHour: 8, endHour: 20 });
  await layoutMatrix(page, lab.tok.dir!, "/critical-fallback", async (p) => { await p.getByRole("tab").nth(1).click(); await expect(p.getByTestId("oncall-row").first()).toBeVisible(); }, "oncall");
  await layoutMatrix(page, lab.tok.dir!, "/critical-fallback", async (p) => { await p.getByRole("tab").nth(2).click(); await expect(p.getByTestId("manual-alert-row").first()).toBeVisible(); }, "manual");
});
