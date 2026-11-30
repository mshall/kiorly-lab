import { expect, test } from "@playwright/test";
import { axe, bench, get, layoutMatrix, newOrder, open, resultFor, seedLab, type Lab } from "./lx-helpers";
import { setSwitch } from "./chain-helpers";

/** FHIR export screen on a private stack, synthetic data only. */
test.describe.configure({ mode: "serial" });
let lab: Lab, benchId: string, orderId: string;
test.beforeAll(async ({ request }) => { lab = await seedLab(request, "fhir"); benchId = await bench(request, lab); orderId = (await newOrder(request, lab, "Synthetic Fhir Patient", "01000000001")).id; });

test("off by default: visible to the administrator with the not-certified wording, no export possible; hidden for people without the permission", async ({ page }) => {
  await open(page, lab.tok.owner!, "/fhir-export");
  await expect(page.getByTestId("fhir-not-certified")).toContainText("not certified");
  await expect(page.getByTestId("switch-fhir")).toHaveAttribute("data-on", "false");
  await expect(page.getByTestId("fhir-disabled")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request export" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "FHIR export" })).toBeVisible();
  await axe(page, "fhir-off");
  await open(page, lab.tok.fin!, "/");
  await expect(page.getByRole("link", { name: "FHIR export" })).toHaveCount(0);
  await open(page, lab.tok.fin!, "/fhir-export");
  await expect(page.getByTestId("route-denied")).toBeVisible();
});

test("turning it on needs a confirmation; export, bundle summary, download, read by id, metadata, validation", async ({ page, request }) => {
  await open(page, lab.tok.owner!, "/fhir-export");
  await page.getByRole("button", { name: "Turn on" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByTestId("switch-fhir")).toHaveAttribute("data-on", "true");
  await expect(page.getByTestId("fhir-status")).toContainText("4.0.1");
  await page.getByRole("button", { name: "Request export" }).click();
  await expect(page.getByTestId("fhir-summary")).toContainText("resources on this page");
  await expect(page.getByTestId("fhir-json")).toContainText('"resourceType": "Bundle"');
  await expect(page.getByTestId("fhir-json")).not.toContainText("nationalId");
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  expect((await dl).suggestedFilename()).toBe("fhir-Patient-page1.json");
  await page.getByLabel("Resource type").selectOption("Observation");
  await page.getByRole("button", { name: "Request export" }).click();
  await expect(page.getByTestId("fhir-summary")).toContainText("No resources on this page"); // nothing released yet
  await resultFor(request, lab, orderId, benchId, 90, { signAndRelease: ["PRINTED"], process: true });
  await page.getByRole("button", { name: "Request export" }).click();
  await expect(page.getByTestId("fhir-json")).toContainText('"resourceType": "Observation"');
  const b = await get(request, "/fhir/Patient?_count=1", lab.tok.owner!);
  await page.getByLabel("Resource type").selectOption("Patient");
  await page.getByLabel(/Read one Patient/).fill(b.entry[0].resource.id);
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await expect(page.getByTestId("fhir-json")).toContainText('"resourceType": "Patient"');
  await page.getByRole("button", { name: "Show capability statement" }).click();
  await expect(page.getByTestId("fhir-json")).toContainText("CapabilityStatement");
  await page.getByLabel("Resources per page (1 to 100)").fill("500");
  await expect(page.getByText("Enter a whole number from 1 to 100.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request export" })).toBeDisabled();
  await page.getByLabel("Resources per page (1 to 100)").fill("50");
  await page.getByLabel("Read one Patient by id").fill("does-not-exist");
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("fhir-mapping")).toContainText("no UCUM claim");
  await axe(page, "fhir-on");
});

test("turning it off stops exports; layout EN/AR, light/dark, 360/1280, axe", async ({ page, request }) => {
  await open(page, lab.tok.owner!, "/fhir-export");
  await page.getByRole("button", { name: "Turn off" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByTestId("switch-fhir")).toHaveAttribute("data-on", "false");
  await expect(page.getByRole("button", { name: "Request export" })).toBeDisabled();
  await setSwitch(request, lab.tok.owner!, "/fhir-export/settings", true);
  await layoutMatrix(page, lab.tok.owner!, "/fhir-export", async (p) => { await expect(p.getByTestId("fhir-not-certified")).toBeVisible(); await expect(p.getByTestId("fhir-status")).toBeVisible(); }, "fhir");
});
