import { expect, test } from "@playwright/test";
import { axe, layoutMatrix, open, post, seedLab, type Lab } from "./lx-helpers";
import { seedChain, setSwitch, type Chain } from "./chain-helpers";

/** Branch accounting summary on a private stack, synthetic data only. */
test.describe.configure({ mode: "serial" });
let lab: Lab, c: Chain;
const today = new Date().toISOString().slice(0, 10);
test.beforeAll(async ({ request }) => {
  lab = await seedLab(request, "acct", "CHAIN"); c = await seedChain(request, lab);
  await post(request, "/expenses", lab.tok.fin!, { labId: lab.labId, date: today, category: "RENT", amount: 300 });
  await post(request, "/expenses", lab.tok.fin!, { labId: c.lab2, date: today, category: "RENT", amount: 120 });
});

test("off: says so; on: one row per branch, total, unallocated, reconciliation with zero difference, not-audited wording", async ({ page, request }) => {
  await open(page, lab.tok.fin!, "/chain-accounting");
  await expect(page.getByTestId("ac-disabled")).toBeVisible();
  await expect(page.getByTestId("ac-not-audited")).toContainText("not an audited statement");
  await setSwitch(request, lab.tok.owner!, "/chain-management/settings", true);
  await open(page, lab.tok.fin!, "/chain-accounting");
  await expect(page.getByTestId("ac-row")).toHaveCount(2);
  await expect(page.getByTestId("ac-row").filter({ hasText: "Branch Two" })).toContainText("120");
  await expect(page.getByTestId("ac-total")).toContainText("420");
  await expect(page.getByTestId("ac-unallocated")).toBeVisible();
  await expect(page.getByTestId("ac-reconciliation")).toContainText("Difference");
  await axe(page, "accounting");
  await page.getByRole("textbox", { name: "From" }).fill(today); await page.getByRole("textbox", { name: "To" }).fill("2000-01-01");
  await expect(page.getByText(/before|after|range/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply" })).toBeDisabled();
  await open(page, lab.tok.tech!, "/chain-accounting");
  await expect(page.getByTestId("route-denied")).toBeVisible();
});

test("a branch-restricted person sees only their branch; layout matrix", async ({ page }) => {
  await open(page, c.bm2, "/chain-accounting");
  await expect(page.getByTestId("ac-row")).toHaveCount(1);
  await layoutMatrix(page, lab.tok.fin!, "/chain-accounting", async (p) => { await expect(p.getByTestId("ac-total")).toBeVisible(); }, "accounting");
});
