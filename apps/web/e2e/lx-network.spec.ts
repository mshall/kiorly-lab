import { expect, test } from "@playwright/test";
import { axe, bench, get, layoutMatrix, newOrder, open, overflowing, put, resultFor, seedLab, verifyFacility, post, type Lab } from "./lx-helpers";

/**
 * Lab Network end to end in the browser, two verified laboratories on a private stack, synthetic data only:
 * partner invitation and acceptance, offers, quote, referral with custody, receipt, results back read-only, B2B invoice, payment, dispute and credit.
 */
test.describe.configure({ mode: "serial" });
let A: Lab, B: Lab, C: Lab, referralId = "", orderNumber = "";
test.beforeAll(async ({ request }) => {
  A = await seedLab(request, "na"); B = await seedLab(request, "nb"); C = await seedLab(request, "nc");
  for (const l of [A, B]) { await verifyFacility(request, l); await put(request, "/participation", l.tok.owner!, { b2bReferral: true }); }
});

test("a lab without the B2B switch sees why nothing works, and stays readable", async ({ page }) => {
  await open(page, C.tok.owner!, "/network");
  await expect(page.getByTestId("network-off")).toContainText("B2B referral switch is off");
  await expect(page.getByText("No partner labs yet.")).toBeVisible();
});

test("partners: invite by lab code, only the invited lab can accept; both see the partnership as active", async ({ page }) => {
  await open(page, A.tok.owner!, "/network");
  await page.getByRole("button", { name: "Invite a lab" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Invite a lab" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Partner lab code").fill("no-such-lab");
  await dlg.getByRole("button", { name: "Invite a lab" }).click();
  await expect(dlg.getByRole("alert").filter({ hasText: "No lab was found with this code." })).toBeVisible(); // an unavailable lab looks the same as an unknown one
  await dlg.getByLabel("Partner lab code").fill(B.slug);
  await dlg.getByRole("button", { name: "Invite a lab" }).click();
  let row = page.getByTestId("partner-row").first();
  await expect(row).toContainText("We invited them"); await expect(row).toContainText("Invited");
  await expect(row.getByRole("button", { name: "Accept" })).toHaveCount(0); // the inviting lab cannot answer
  await open(page, B.tok.owner!, "/network");
  row = page.getByTestId("partner-row").first();
  await expect(row).toContainText("They invited us");
  await row.getByRole("button", { name: "Accept" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Accept" }).click();
  await expect(row).toContainText("Active");
});

test("offers: the partner publishes a price and turnaround; a bad price is refused", async ({ page }) => {
  await open(page, B.tok.owner!, "/network");
  await page.getByRole("tab", { name: "Our offers" }).click();
  await expect(page.getByText("No offers yet.")).toBeVisible();
  await page.getByRole("button", { name: "Save offer" }).click();
  await expect(page.getByRole("alert").first()).toContainText("This field is required.");
  await page.getByLabel("Test code").fill("glu"); await page.getByLabel("Price").fill("25"); await page.getByLabel("Turnaround (hours)").fill("24");
  await page.getByRole("button", { name: "Save offer" }).click();
  await expect(page.getByRole("row", { name: /GLU/ })).toContainText("24");
});

test("referral: quote, draft, send, accept by the performing lab, receipt by global specimen id, custody shown on both sides", async ({ page, request }) => {
  const o = await newOrder(request, A, "Referred Browser Synthetic", "+201000009201");
  orderNumber = (await get(request, `/orders/${o.id}`, A.tok.rec!)).orderNumber;
  await open(page, A.tok.rec!, "/network");
  await page.getByRole("tab", { name: "Referrals" }).click();
  await page.getByRole("button", { name: "New referral" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("combobox", { name: "Partner", exact: true }).selectOption({ label: B.name });
  await dlg.getByLabel("Find the order").fill(orderNumber);
  await dlg.getByRole("button", { name: "Look up" }).click();
  await expect(dlg.getByText(orderNumber)).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Create draft referral" })).toBeDisabled(); // no quote, no consent yet
  await dlg.getByLabel(/Partner test for GLU/).selectOption("GLU");
  await dlg.getByRole("button", { name: "Get quote" }).click();
  await expect(dlg.getByTestId("quote-box")).toContainText("25");
  await expect(dlg.getByRole("button", { name: "Create draft referral" })).toBeDisabled(); // consent still missing
  await dlg.getByLabel(/The patient agreed/).check();
  await dlg.getByRole("button", { name: "Create draft referral" }).click();
  const row = page.getByTestId("referral-row").first();
  await expect(row).toContainText("Draft"); await expect(row).toContainText("Sender");
  await row.getByRole("button", { name: "Open" }).click();
  await page.getByRole("dialog", { name: /^Referral / }).getByRole("button", { name: "Send to partner" }).click();
  await expect(page.getByRole("dialog", { name: /^Referral / })).toContainText("Sent");
  referralId = (await get(request, "/network/referrals", A.tok.rec!))[0].id;
  // the performing lab
  await open(page, B.tok.tech!, "/network");
  await page.getByRole("tab", { name: "Referrals" }).click();
  const brow = page.getByTestId("referral-row").first();
  await expect(brow).toContainText("Performing lab");
  await brow.getByRole("button", { name: "Open" }).click();
  const d2 = page.getByRole("dialog", { name: /^Referral / });
  await expect(d2).toContainText("Referred Browser Synthetic"); // the performing lab sees the patient; the sender's order id never appears
  expect(await d2.innerText()).not.toContain(orderNumber);
  await d2.getByRole("button", { name: "Accept" }).click();
  await page.getByRole("dialog", { name: "Accept this referral?" }).getByRole("button", { name: "Accept" }).click();
  await expect(d2).toContainText("Accepted");
  await d2.getByRole("button", { name: "Record receipt" }).click();
  const rcv = page.getByRole("dialog", { name: "Record receipt" });
  await expect(rcv.getByRole("button", { name: "Record receipt" })).toBeDisabled(); // nothing scanned yet
  await rcv.getByRole("checkbox").first().check();
  await rcv.getByLabel("Temperature on arrival (°C)").fill("4");
  await rcv.getByRole("button", { name: "Record receipt" }).click();
  await expect(d2).toContainText("Received");
  await expect(d2.getByRole("table")).toContainText("kxsp_"); // global specimen id in the custody table
  await expect(d2).toContainText("Specimens received");
  await axe(page, "referral-detail");
});

test("results come back read-only with the performing lab's name; the sender cannot edit them", async ({ page, request }) => {
  const ref = await get(request, `/network/referrals/${referralId}`, B.tok.tech!);
  const benchId = await bench(request, B);
  await resultFor(request, B, ref.receivingOrderId, benchId, 90, { process: true, signAndRelease: ["LAB_NETWORK"] });
  await open(page, A.tok.tech!, "/network");
  await page.getByRole("tab", { name: "Referrals" }).click();
  const row = page.getByTestId("referral-row").first();
  await expect(row).toContainText("Results returned");
  await row.getByRole("button", { name: "Open" }).click();
  const box = page.getByTestId("received-results");
  await expect(box).toContainText("Read only");
  await expect(box).toContainText("cannot be edited here");
  await expect(box.getByTestId("received-result-row").first()).toContainText("90");
  await expect(box).toContainText("Performing lab");
  await expect(box.locator("input, textarea, select, button")).toHaveCount(0);
  await axe(page, "received-results");
});

test("B2B invoice: the paying lab records a payment, raises a dispute; the issuing lab resolves it with a credit; settlement nets it", async ({ page }) => {
  await open(page, A.tok.fin!, "/network");
  await page.getByRole("tab", { name: "Invoices" }).click();
  await expect(page.getByText(/The paying lab records a payment and the issuing lab confirms/)).toBeVisible();
  const row = page.getByTestId("invoice-row").first();
  await expect(row).toContainText("Payer"); await expect(row).toContainText("25");
  await row.getByRole("button", { name: "Record payment" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByLabel("Amount").fill("10"); await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required."); // reference missing
  await dlg.getByLabel("Reference").fill("TRX-SYN-1");
  await dlg.getByRole("button", { name: "Save" }).click();
  await row.getByRole("button", { name: "Raise a dispute" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Disputed amount").fill("5"); await dlg.getByLabel("Note").fill("price differs from the quote");
  await dlg.getByRole("button", { name: "Raise a dispute" }).click();
  await page.getByRole("tab", { name: "Disputes" }).click();
  await expect(page.getByTestId("dispute-row")).toContainText("Open");
  await expect(page.getByTestId("dispute-row").getByRole("button", { name: "Resolve" })).toHaveCount(0); // only the issuer resolves
  await expect(page.getByTestId("dispute-row").getByRole("button", { name: "Withdraw" })).toBeVisible(); // the payer can withdraw its own dispute
  await open(page, B.tok.fin!, "/network");
  await page.getByRole("tab", { name: "Disputes" }).click();
  await page.getByTestId("dispute-row").getByRole("button", { name: "Resolve" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Resolve" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Resolution").fill("credit note for the price difference");
  await dlg.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByTestId("dispute-row")).toContainText("Resolved");
  await page.getByRole("tab", { name: "Settlement" }).click();
  await page.getByRole("combobox", { name: "Partner", exact: true }).selectOption({ label: A.name });
  await expect(page.getByText("We are owed")).toBeVisible();
  await expect(page.getByText("No Kiorly marketplace commission applies")).toBeVisible();
});

test("layout: EN and AR, light and dark, 360 and 1280 px, axe clean, no horizontal scroll", async ({ page }) => {
  test.setTimeout(400_000);
  await layoutMatrix(page, A.tok.fin!, "/network", async (p) => { await expect(p.getByTestId("partner-row").first()).toBeVisible(); }, "partners");
  await layoutMatrix(page, A.tok.fin!, "/network", async (p) => { await p.getByRole("tab").nth(2).click(); await expect(p.getByTestId("referral-row").first()).toBeVisible(); }, "referrals");
  await layoutMatrix(page, A.tok.fin!, "/network", async (p) => { await p.getByRole("tab").nth(3).click(); await expect(p.getByTestId("invoice-row").first()).toBeVisible(); }, "invoices");
  expect(await overflowing(page)).toEqual([]);
  void post;
});
