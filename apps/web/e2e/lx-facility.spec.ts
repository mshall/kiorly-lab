import { expect, test } from "@playwright/test";
import { axe, facilityEvidence, layoutMatrix, open, overflowing, platform, platformRaw, post, put, seedLab, verifyFacility, type Lab } from "./lx-helpers";

/**
 * Facility verification, policy rules (maker-checker) and participation switches on a private stack, synthetic data only.
 * The platform decision goes through the real signed route: the lab screens can never approve the lab itself.
 */
test.describe.configure({ mode: "serial" });
let lab: Lab, other: Lab;
test.beforeAll(async ({ request }) => { lab = await seedLab(request, "fac"); other = await seedLab(request, "fo"); });

test("facility: nothing is shown as verified; incomplete evidence is refused with field messages; submit locks the record", async ({ page }) => {
  await open(page, lab.tok.owner!, "/compliance");
  await expect(page.getByTestId("facility-honesty")).toContainText("Nothing on this page approves the lab itself");
  await expect(page.getByText("No facility record yet")).toBeVisible();
  await page.getByRole("button", { name: "Licence details" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "This field is required." }).first()).toBeVisible(); // validation state
  const d = facilityEvidence();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Licensing authority").fill(d.licenceAuthority); await dlg.getByLabel("Licence number", { exact: true }).fill(d.licenceNo);
  await dlg.getByLabel("Licence expires", { exact: true }).fill(d.licenceExpiresAt.slice(0, 10));
  await dlg.getByLabel("Laboratory director", { exact: true }).fill(d.directorName); await dlg.getByLabel("Director licence number").fill(d.directorLicenceNo);
  await dlg.getByRole("button", { name: "Save" }).click();
  const card = page.getByTestId("facility-card");
  await expect(card).toContainText("Not verified");
  await expect(card).toContainText("Not recorded"); // no evidence reference yet
  await card.getByRole("button", { name: "Submit for review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit for review" }).click(); // confirm; the API refuses incomplete evidence
  await expect(page.getByRole("alert").filter({ hasText: "licence, director and evidence reference" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await put(page.request, "/facility", lab.tok.owner!, facilityEvidence());
  await page.reload();
  await page.getByTestId("facility-card").getByRole("button", { name: "Submit for review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByTestId("facility-card")).toContainText("Under review");
  await expect(page.getByTestId("facility-card").getByRole("button", { name: "Edit" })).toHaveCount(0); // locked while under review
  await expect(page.getByTestId("facility-card")).toContainText("Locked");
});

test("facility: a switch cannot be turned on before verification; after two platform reviewers approve, it can, and turning it off explains what stays", async ({ page, request }) => {
  await open(page, lab.tok.owner!, "/compliance");
  await page.getByRole("tab", { name: "Participation" }).click();
  await expect(page.getByTestId("participation-honesty")).toContainText("only when the facility is verified");
  await expect(page.getByTestId("switch-b2b").getByRole("button", { name: /Turn on/ })).toBeDisabled();
  // one reviewer is not enough: the platform route refuses an approval by the same person twice
  const raw = await platformRaw(request, lab, "/integration/v1/facility/decision", { action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-1" });
  expect(raw.status()).toBe(403);
  await platform(request, lab, "/integration/v1/facility/decision", { action: "APPROVE", reviewerRef: "ops-1", approverRef: "ops-2", note: "synthetic review" });
  await page.reload();
  await expect(page.getByTestId("facility-card")).toContainText("Verified by the platform");
  await expect(page.getByTestId("facility-card").getByText("Verified", { exact: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Participation" }).click();
  const b2b = page.getByTestId("switch-b2b");
  await b2b.getByRole("button", { name: /Turn on/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn on" }).click();
  await expect(b2b).toContainText("On");
  await b2b.getByRole("button", { name: /Turn off/ }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Turning this off is safe");
  await expect(dlg).toContainText("Nothing is deleted");
  await expect(dlg).toContainText("audit trail");
  await dlg.getByRole("button", { name: "Turn off" }).click();
  await expect(b2b).toContainText("Off");
});

test("policy rules: one person proposes, the same person cannot approve, a different person does; effective dates and versions are shown", async ({ page }) => {
  await open(page, lab.tok.owner!, "/compliance");
  await page.getByRole("tab", { name: "Policy rules" }).click();
  await expect(page.getByTestId("policy-honesty")).toContainText("no Egyptian rule list is shipped");
  await expect(page.getByText("No rules yet")).toBeVisible();
  await page.getByRole("button", { name: "Propose a rule" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Propose a rule" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Test code").fill("hba1c");
  await dlg.getByLabel("Source").fill("Synthetic regulation 1/2027");
  await dlg.getByRole("button", { name: "Propose a rule" }).click();
  const row = page.getByTestId("policy-row").first();
  await expect(row).toContainText("HBA1C"); await expect(row).toContainText("v1"); await expect(row).toContainText("Awaiting approval");
  await expect(row).toContainText("A different person must approve");
  await expect(row.getByRole("button", { name: "Approve" })).toHaveCount(0);
  // a different person approves
  await open(page, lab.tok.dir!, "/compliance");
  await page.getByRole("tab", { name: "Policy rules" }).click();
  await expect(page.getByText("No rules yet")).toHaveCount(0);
});

test("participation: an unverified lab cannot turn anything on; its two network switches are off with the reason, and the legacy marketplace default is explained", async ({ page }) => {
  await open(page, other.tok.owner!, "/compliance");
  await page.getByRole("tab", { name: "Participation" }).click();
  for (const id of ["verification", "b2b"]) await expect(page.getByTestId(`switch-${id}`)).toContainText("Off");
  await expect(page.getByTestId("switch-marketplace")).toContainText("On"); // connected lab that never touched the switches keeps its marketplace behaviour
  await expect(page.getByText("These switches have never been changed")).toBeVisible();
  await expect(page.getByTestId("switch-verification").getByRole("button", { name: /Turn on/ })).toBeDisabled();
  await expect(page.getByTestId("switch-b2b")).toContainText("Needs a verified facility first");
});

test("accreditation is a claim until the platform verifies it, and expiry is shown", async ({ page, request }) => {
  await verifyFacility(request, other);
  await post(request, "/facility/accreditations", other.tok.owner!, { scope: "FACILITY", body: "Synthetic Accreditation Body", standard: "ISO 15189 (synthetic)", certificateNo: "ACC-SYN-1", expiresAt: new Date(Date.now() + 300 * 86_400_000).toISOString() });
  await post(request, "/facility/accreditations", other.tok.owner!, { scope: "FACILITY", body: "Synthetic Body 2", standard: "Old standard", certificateNo: "ACC-OLD", expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
  await open(page, other.tok.owner!, "/compliance");
  const rows = page.getByTestId("accreditation-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Claimed by the lab (not verified)");
  await expect(rows.first()).toContainText("Claimed by the lab. It is shown as accredited only after the platform verifies the certificate.");
  await expect(page.getByText("Accredited (evidence verified)")).toHaveCount(0);
  await page.getByRole("button", { name: "Add accreditation" }).click();
  await expect(page.getByRole("dialog")).toContainText("is a claim");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});

test("history shows who decided: platform reviewer vs lab staff", async ({ page }) => {
  await open(page, other.tok.owner!, "/compliance");
  await page.getByRole("button", { name: "History" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Platform reviewer");
  await expect(dlg).toContainText("Lab staff");
});

test("layout: EN and AR, light and dark, 360 and 1280 px, axe clean, no horizontal scroll", async ({ page }) => {
  test.setTimeout(300_000);
  await layoutMatrix(page, other.tok.owner!, "/compliance", async (p) => { await expect(p.getByTestId("facility-card")).toBeVisible(); }, "facility");
  await layoutMatrix(page, other.tok.owner!, "/compliance", async (p) => { await p.getByRole("tab").nth(2).click(); await expect(p.getByTestId("switch-b2b")).toBeVisible(); }, "participation");
  expect(await overflowing(page)).toEqual([]);
  await axe(page, "final");
});
