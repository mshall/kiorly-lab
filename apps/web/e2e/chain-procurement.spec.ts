import { expect, test } from "@playwright/test";
import { axe, get, layoutMatrix, open, seedLab, type Lab } from "./lx-helpers";
import { procRequest, seedChain, setSwitch, type Chain } from "./chain-helpers";

/** Central procurement screens on a private stack, synthetic data only. */
test.describe.configure({ mode: "serial" });
let lab: Lab, c: Chain;
test.beforeAll(async ({ request }) => { lab = await seedLab(request, "proc", "CHAIN"); c = await seedChain(request, lab); });

test("off by default: administrator sees it with the off note; others do not see it; turning on asks first", async ({ page }) => {
  await open(page, lab.tok.owner!, "/procurement");
  await expect(page.getByTestId("pr-disabled")).toBeVisible();
  await expect(page.getByTestId("switch-chain-off")).toBeVisible();
  await open(page, lab.tok.fin!, "/");
  await expect(page.getByRole("link", { name: "Central procurement" })).toHaveCount(0);
  await open(page, lab.tok.owner!, "/procurement");
  await page.getByRole("button", { name: "Turn on" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByTestId("switch-chain")).toHaveAttribute("data-on", "true");
  await expect(page.getByRole("tab", { name: "Approval queue" })).toBeVisible();
  await open(page, lab.tok.fin!, "/");
  await expect(page.getByRole("link", { name: "Central procurement" })).toBeVisible();
});

test("a branch manager creates (with validation) and submits a request; sees only the Requests tab", async ({ page }) => {
  await open(page, c.bm2, "/procurement");
  await expect(page.getByRole("tab", { name: "Approval queue" })).toHaveCount(0);
  await page.getByRole("button", { name: "New request" }).click();
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByText("Add at least one item with a quantity.")).toBeVisible();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Item").selectOption({ label: "CHA1 · Item CHA1" });
  await dlg.getByLabel("Quantity").fill("0");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByText("Choose an item and a quantity above 0 for every line.")).toBeVisible();
  await dlg.getByLabel("Quantity").fill("6");
  await page.getByRole("button", { name: "Save as draft" }).click();
  const row = page.getByTestId("pr-row").first();
  await expect(row).toHaveAttribute("data-status", "DRAFT");
  await row.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByTestId("pr-row").first()).toHaveAttribute("data-status", "SUBMITTED");
  await page.getByTestId("pr-row").first().getByRole("button", { name: "View" }).click();
  await expect(page.getByTestId("pr-detail")).toContainText("CHA1");
  await axe(page, "pr-requests");
});

test("approval queue: maker-checker blocks your own request; another approver approves, rejection needs a reason", async ({ page, request }) => {
  await procRequest(request, lab.tok.owner!, [{ itemId: c.itemB, qty: 2 }], { submit: true }); // made by the owner
  await procRequest(request, c.bm2, [{ itemId: c.itemB, qty: 3 }], { labId: c.lab2, submit: true });
  await open(page, lab.tok.owner!, "/procurement");
  await page.getByRole("tab", { name: "Approval queue" }).click();
  await expect(page.getByTestId("pr-maker-checker")).toBeVisible();
  const own = page.getByTestId("pr-queue-item").filter({ has: page.getByTestId("pr-own") });
  await expect(own.getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(own.getByRole("button", { name: "Reject" })).toBeDisabled();
  await axe(page, "pr-queue");
  // the director (a different person) can decide on the owner's request and on the branch request
  await open(page, lab.tok.dir!, "/procurement");
  await page.getByRole("tab", { name: "Approval queue" }).click();
  const items = page.getByTestId("pr-queue-item");
  await expect(items).toHaveCount(3);
  await items.nth(0).getByRole("button", { name: "Reject" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel(/Reason for rejecting/).fill("no");
  await expect(page.getByText("Write at least 5 characters.")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Reject" })).toBeDisabled();
  await dlg.getByLabel(/Reason for rejecting/).fill("Not needed this month");
  await dlg.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByTestId("pr-queue-item")).toHaveCount(2);
  for (const left of [1, 0]) {
    await page.getByTestId("pr-queue-item").first().getByRole("button", { name: "Approve" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await expect(page.getByTestId("pr-queue-item")).toHaveCount(left);
  }
  await expect(page.getByText("No requests are waiting for approval.")).toBeVisible();
});

test("consolidated: sums per item and branch; an item without a supplier stops the order; then draft purchase orders are created", async ({ page, request }) => {
  const own = await procRequest(request, c.bm2, [{ itemId: c.itemNoSupplier, qty: 1 }], { labId: c.lab2, submit: true });
  await open(page, lab.tok.dir!, "/procurement");
  await page.getByRole("tab", { name: "Consolidated" }).click();
  await expect(page.getByTestId("pr-pending")).toContainText("1 requests still wait");
  await expect(page.getByTestId("pr-cons-row").filter({ hasText: "CHB2" })).toHaveCount(1); await expect(page.getByTestId("pr-cons-row").filter({ hasText: "CHA1" })).toContainText("Branch Two");
  await axe(page, "pr-consolidated");
  // approve the supplier-less request through the API as the director, then try to order
  await (await request.post(`${process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3297"}/api/v1/procurement/requests/${own.id}/approve`, { headers: { authorization: `Bearer ${lab.tok.dir}` }, data: {} })).ok();
  await page.reload(); await page.getByRole("tab", { name: "Consolidated" }).click();
  await expect(page.getByTestId("pr-cons-row")).toHaveCount(3);
  await page.getByRole("button", { name: "Create draft purchase orders" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create draft purchase orders" }).click();
  await expect(page.getByTestId("pr-no-supplier")).toContainText("CHN3");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // cancel that request, then order the rest
  await page.getByRole("tab", { name: "Requests" }).click();
  await page.getByTestId("pr-row").filter({ hasText: own.number }).getByRole("button", { name: "Cancel request" }).click();
  await expect(page.getByTestId("pr-row").filter({ hasText: own.number })).toHaveAttribute("data-status", "CANCELLED");
  await page.getByRole("tab", { name: "Consolidated" }).click();
  await page.getByRole("button", { name: "Create draft purchase orders" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create draft purchase orders" }).click();
  await expect(page.getByTestId("pr-made")).toContainText("1 draft purchase orders created");
  const pos = await get(request, "/inventory/purchase-orders", lab.tok.owner!);
  expect(pos.length).toBe(1); expect(pos[0].status).toBe("DRAFT");
  await expect(page.getByTestId("pr-requests-ordered")).toHaveCount(0);
});

test("layout EN/AR, light/dark, 360/1280, axe; switching off hides the module again", async ({ page, request }) => {
  await layoutMatrix(page, lab.tok.owner!, "/procurement", async (p) => { await expect(p.getByTestId("pr-row").first()).toBeVisible(); }, "procurement");
  await setSwitch(request, lab.tok.owner!, "/chain-management/settings", false);
  await open(page, lab.tok.fin!, "/");
  await expect(page.getByRole("link", { name: "Central procurement" })).toHaveCount(0);
});
