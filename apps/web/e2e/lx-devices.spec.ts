import { expect, test } from "@playwright/test";
import { axe, layoutMatrix, open, post, seedLab, type Lab } from "./lx-helpers";

/** Device registry and gateway credentials: the validation badge never overstates, keys are shown once, rotation and revocation need confirmation. Private stack, synthetic data. */
let lab: Lab;
test.beforeAll(async ({ request }) => {
  lab = await seedLab(request, "dev");
  await post(request, "/instruments", lab.tok.owner!, { name: "Unregistered Analyzer", kind: "MANUAL_BENCH" });
  await post(request, "/catalogue/analytes", lab.tok.owner!, { code: "GLUD", nameEn: "Glucose (synthetic)", unit: "mg/dL" }); // the seeded lab starts with an empty catalogue
});

test("gateway: the key is shown exactly once; rotate keeps the old key for a grace period; revoke is final and confirmed", async ({ page }) => {
  await open(page, lab.tok.owner!, "/devices");
  await expect(page.getByTestId("device-honesty")).toContainText("No real analyzer has been connected or validated");
  await expect(page.getByText("No gateways yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add gateway" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Add gateway" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Gateway name").fill("Lab PC gateway");
  await dlg.getByRole("button", { name: "Add gateway" }).click();
  const box = page.getByTestId("gateway-key-box");
  await expect(box).toContainText("shown only once");
  const key = (await page.getByTestId("gateway-key").innerText()).trim();
  expect(key).toMatch(/^kxg_/);
  await axe(page, "key-box");
  await box.getByRole("button", { name: "I have saved it" }).click();
  const row = page.getByTestId("gateway-row").first();
  await expect(row).toContainText("Lab PC gateway");
  await expect(row).toContainText(key.slice(0, 8));
  expect(await page.content(), "the full key is gone from the page after it is closed").not.toContain(key);
  await expect(row).toContainText("Never"); // not seen yet: no claim of being connected
  await row.getByRole("button", { name: "Rotate key" }).click();
  dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("old key keeps working");
  await dlg.getByRole("button", { name: "Rotate key" }).click();
  const key2 = (await page.getByTestId("gateway-key").innerText()).trim();
  expect(key2).not.toBe(key);
  await page.getByTestId("gateway-key-box").getByRole("button", { name: "I have saved it" }).click();
  await expect(row).toContainText("Old key also works until");
  await row.getByRole("button", { name: "Revoke" }).click();
  dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("cannot be reactivated");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(row.getByRole("button", { name: "Revoke" })).toBeVisible(); // cancelling changed nothing
  await row.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
  await expect(row).toContainText("Revoked");
  await expect(row.getByRole("button", { name: "Rotate key" })).toHaveCount(0);
});

test("device registry: a new model is 'simulated only'; raising needs evidence; the badge says what was and was not tested", async ({ page }) => {
  await open(page, lab.tok.owner!, "/devices");
  await page.getByRole("tab", { name: "Device registry" }).click();
  await page.getByRole("button", { name: "Add device model" }).click();
  let dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("starts as \"simulated only\"");
  await dlg.getByLabel("Manufacturer").fill("Synthetic Devices"); await dlg.getByLabel("Model").fill("SD-100");
  await dlg.getByRole("button", { name: "Save" }).click();
  const row = page.getByTestId("model-row").filter({ hasText: "SD-100" });
  const badge = row.getByTestId("validation-badge");
  await expect(badge).toHaveAttribute("data-status", "SIMULATED");
  await expect(badge).toContainText("Simulated only: not tested with this instrument");
  await expect(badge).not.toContainText(/validated|certified|approved/i);
  await row.getByRole("button", { name: "Change status" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Validation status").selectOption("PROTOCOL_TESTED");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required."); // evidence required to raise
  await dlg.getByLabel("Evidence reference").fill("bench-test-record-001 (synthetic)");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(row.getByTestId("validation-badge")).toHaveAttribute("data-status", "PROTOCOL_TESTED");
  await expect(row.getByTestId("validation-badge")).toContainText(/no instrument was connected/i);
  await expect(row.getByTestId("validation-badge")).not.toContainText("Validated on the physical instrument");
});

test("an instrument with no registry entry is shown as 'not registered', never as validated", async ({ page }) => {
  await open(page, lab.tok.owner!, "/devices");
  await page.getByRole("tab", { name: "Device registry" }).click();
  const row = page.getByTestId("instrument-row").filter({ hasText: "Unregistered Analyzer" });
  await expect(row.getByTestId("validation-badge")).toHaveAttribute("data-status", "UNREGISTERED");
  await expect(row).toContainText(/no validation claimed/i);
  await row.getByRole("button", { name: "Link to model" }).click();
  await expect(page.getByRole("dialog")).toContainText("SD-100");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});

test("device connection and test mapping (Lab Device Gateway): a password is refused, only a reference is kept; a mapping with unit and measuring range is added", async ({ page }) => {
  await open(page, lab.tok.owner!, "/devices");
  await page.getByRole("tab", { name: "Device registry" }).click();
  const row = page.getByTestId("instrument-row").filter({ hasText: "Unregistered Analyzer" });
  await row.getByTestId("device-config").click();
  const dlg = page.getByTestId("device-config-dialog");
  await expect(dlg).toContainText("switched off until each analyzer model is validated");
  await dlg.getByLabel("Address").fill("10.20.0.4");
  await dlg.getByLabel("Port").fill("5000");
  await dlg.getByLabel("Device credential reference").fill("Sup3rSecret!");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText(/reference/i);
  await dlg.getByLabel("Device credential reference").fill("env://LAB_ANALYZER_1_PASSWORD");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved").first()).toBeVisible();
  await expect(dlg).toContainText("No mapping: the analyte codes of the catalogue are used.");
  await dlg.getByRole("button", { name: "Add mapping" }).click();
  const f = page.getByTestId("mapping-form");
  await f.getByLabel("Device code").fill("GLU-D");
  await f.getByLabel("Analyte").selectOption({ label: "GLUD · Glucose (synthetic)" });
  await f.getByLabel("Expected unit").fill("mg/dL");
  await f.getByLabel("Lowest measurable").fill("10");
  await f.getByLabel("Highest measurable").fill("600");
  await f.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByTestId("mapping-row")).toContainText("GLU-D");
  await expect(dlg.getByTestId("mapping-row")).toContainText("mg/dL");
  await axe(page, "device-config");
  await dlg.getByRole("button", { name: "Close" }).click();
});

test("unmatched results queue: empty state and the permission to reach it", async ({ page }) => {
  await open(page, lab.tok.owner!, "/devices");
  await page.getByRole("tab", { name: "Unmatched results" }).click();
  await expect(page.getByText("No unmatched results.")).toBeVisible();
  await expect(page.getByText("never applied automatically")).toBeVisible();
});

test("layout: EN and AR, light and dark, 360 and 1280 px, axe clean, no horizontal scroll", async ({ page }) => {
  test.setTimeout(300_000);
  await post(page.request, "/analyzers/gateways", lab.tok.owner!, { labId: lab.labId, name: "Layout gateway" });
  await layoutMatrix(page, lab.tok.owner!, "/devices", async (p) => { await expect(p.getByTestId("gateway-row").first()).toBeVisible(); }, "gateways");
  await layoutMatrix(page, lab.tok.owner!, "/devices", async (p) => { await p.getByRole("tab").nth(1).click(); await expect(p.getByTestId("model-row").first()).toBeVisible(); }, "registry");
});
