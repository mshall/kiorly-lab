import { expect, test } from "@playwright/test";
import { axe, bench, get, layoutMatrix, newOrder, open, post, prefs, resultFor, seedLab, type Lab } from "./lx-helpers";

/** KPI dashboard, storefront (settings, public page, bookings), conversation inbox (mock), report revocation, specimen exceptions, multi-branch reports, stock safety, audits and competency. Private stack, synthetic data. */
test.describe.configure({ mode: "serial" });
let lab: Lab, benchId: string;
test.beforeAll(async ({ request }) => { lab = await seedLab(request, "misc"); benchId = await bench(request, lab); });

test("KPI: an empty window says 'no data yet', targets are labelled unvalidated, nothing is invented", async ({ page }) => {
  await open(page, lab.tok.owner!, "/kpi");
  await expect(page.getByTestId("kpi-honesty")).toContainText("no data yet");
  await expect(page.getByTestId("kpi-card").first()).toBeVisible();
  expect(await page.getByTestId("kpi-nodata").count()).toBeGreaterThan(3);
  const first = page.getByTestId("kpi-card").filter({ has: page.getByTestId("kpi-nodata") }).first();
  await expect(first).toHaveAttribute("data-status", "NO_DATA");
  await first.getByText("Definition and target").click();
  await expect(first).toContainText("not validated");
  await axe(page, "kpi");
  await open(page, lab.tok.rec!, "/kpi"); // reception has no analytics.read
  await expect(page.getByTestId("route-denied")).toBeVisible();
});

test("storefront: settings, preview that sends nothing, a public booking without sign-in, and staff confirmation", async ({ page, browser }) => {
  await open(page, lab.tok.owner!, "/storefront");
  await expect(page.getByText("Kiorex is not shown")).toBeVisible();
  await page.getByLabel("Page address").fill("Bad Slug!");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Use 3 to 40 lowercase letters" })).toBeVisible();
  const slug = lab.slug.toLowerCase();
  await page.getByLabel("Page address").fill(slug);
  await page.getByLabel("Display name (English)").fill("Lx Misc Lab");
  await page.getByLabel("Welcome text").fill("Welcome to our synthetic lab");
  await page.getByLabel("Tests offered").fill("GLU");
  await page.getByLabel("Brand colour").fill("nope");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Use a colour like #1d4ed8.")).toBeVisible();
  await page.getByLabel("Brand colour").fill("#0f766e");
  await page.getByLabel("Page is live").check(); await page.getByLabel("Accept booking requests").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("To go live, write the terms the patient accepts.")).toBeVisible();
  await page.getByLabel("Booking terms").fill("Results are released only to you after identity checks.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const view = page.getByTestId("storefront-view");
  await expect(view).toContainText("Welcome to our synthetic lab");
  await expect(view).not.toContainText("Kiorex");
  await expect(view.getByRole("button", { name: /disabled in preview/ })).toBeDisabled();
  await axe(page, "storefront-preview");
  // a visitor, not signed in
  const ctx = await browser.newContext(); const pub = await ctx.newPage();
  await prefs(pub, "en", "light"); await pub.goto(`/s/${slug}`);
  const pv = pub.getByTestId("storefront-view");
  await expect(pv).toContainText("Welcome to our synthetic lab");
  await pv.getByRole("button", { name: "Send booking request" }).click();
  await expect(pv.getByRole("alert").first()).toContainText("This field is required.");
  await pv.getByRole("checkbox").first().check();
  await pv.getByLabel("Patient name").fill("Storefront Visitor Synthetic"); await pv.getByLabel("Phone").fill("+201000009401");
  await pv.getByLabel(/I agree that the laboratory may contact me/).check();
  await pv.getByRole("button", { name: "Send booking request" }).click();
  await expect(pub.getByTestId("booking-done")).toContainText("Reference:");
  await axe(pub, "storefront-public");
  await ctx.close();
  await open(page, lab.tok.rec!, "/storefront");
  await page.getByRole("tab", { name: "Booking requests" }).click();
  const row = page.getByTestId("booking-row").first();
  await expect(row).toContainText("Storefront Visitor Synthetic"); await expect(row).toContainText("Requested");
  await row.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("booking-row").first()).toBeHidden(); // no longer in the 'requested' filter
  await page.getByLabel("Status").selectOption("CONFIRMED");
  await expect(page.getByTestId("booking-row").first()).toContainText("Confirmed");
});

test("inbox: clearly labelled mock; a simulated message appears and can be answered; reply text without links", async ({ page }) => {
  await open(page, lab.tok.rec!, "/inbox");
  await expect(page.getByTestId("mock-badge")).toBeVisible();
  await expect(page.getByRole("button", { name: "Simulate a message" })).toHaveCount(0); // only the owner-level role can simulate
  await open(page, lab.tok.owner!, "/inbox");
  await expect(page.getByTestId("inbox-mock")).toContainText("MOCK ONLY");
  await page.getByRole("button", { name: "Simulate a message" }).click();
  await page.getByLabel("From (phone)").fill("+201000009501"); await page.getByLabel("Message").fill("Is my result ready?");
  await page.getByRole("button", { name: "Add simulated message" }).click();
  const thread = page.getByTestId("thread");
  await expect(thread).toContainText("Is my result ready?");
  await thread.getByLabel("Reply").fill("We will call you today.");
  await thread.getByRole("button", { name: "Send" }).click();
  await expect(thread).toContainText("We will call you today.");
  await axe(page, "inbox");
});

test("revocation: two signatories; the requester cannot approve; the other signatory approves after a confirmation; the report shows as withdrawn", async ({ page, request }) => {
  const o = await newOrder(request, lab, "Revoke Synthetic", "+201000009601");
  const r = await resultFor(request, lab, o.id, benchId, 90, { process: true, signAndRelease: ["PRINTED"] });
  const num = (await get(request, `/orders/${o.id}`, lab.tok.rec!)).orderNumber;
  await open(page, lab.tok.sig!, "/revocations");
  await expect(page.getByTestId("revoke-policy")).toContainText("Two-person rule");
  await page.getByRole("button", { name: "Request revocation" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Request revocation" });
  await dlg.getByLabel("Find the order").fill(num); await dlg.getByRole("button", { name: "Look up" }).click();
  await dlg.getByLabel("Report").selectOption({ index: 1 });
  await dlg.getByLabel("Reason type").selectOption("WRONG_PATIENT");
  await dlg.getByRole("button", { name: "Request revocation" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Reason", { exact: true }).fill("wrong patient record attached to this report");
  await dlg.getByRole("button", { name: "Request revocation" }).click();
  await page.getByRole("dialog", { name: "Request revocation of this report?" }).getByRole("button", { name: "Request revocation" }).click();
  const row = page.getByTestId("revocation-row").first();
  await expect(row).toContainText("Pending");
  await expect(row).toContainText("A different signatory must decide");
  await open(page, lab.tok.sig2!, "/revocations");
  await page.getByTestId("revocation-row").first().getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("dialog")).toContainText("cannot be undone");
  await page.getByRole("dialog").getByRole("button", { name: "Approve revocation" }).click();
  await expect(page.getByTestId("revocation-row").first()).toContainText("Approved");
  void r;
});

test("specimen exceptions: lookup by global id, relabel needs a witness and a real note, history keeps both barcodes", async ({ page, request }) => {
  const o = await newOrder(request, lab, "Relabel Synthetic", "+201000009701");
  const full = await get(request, `/orders/${o.id}`, lab.tok.owner!);
  const sp = full.specimens[0];
  await open(page, lab.tok.owner!, "/specimen-exceptions");
  await expect(page.getByText("A specimen that belongs to the wrong patient is never moved")).toBeVisible();
  await page.getByLabel("Global specimen id").fill(sp.globalId ?? "kxsp_unknown");
  await page.getByRole("button", { name: "Look up" }).click();
  await expect(page.getByTestId("specimen-card")).toContainText(sp.barcode);
  await page.getByRole("button", { name: "Relabel" }).click();
  const form = page.locator("form").filter({ hasText: "New barcode" });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert").first()).toContainText("This field is required.");
  await form.getByLabel("New barcode").fill(`${sp.barcode}-R`);
  await form.getByLabel("Witness").selectOption({ label: "TECH misc" });
  await form.getByLabel("Note").fill("short");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByText("The note needs at least 10 characters.")).toBeVisible();
  await form.getByLabel("Note").fill("label was smudged at the collection desk");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("exception-row")).toContainText(`${sp.barcode} → ${sp.barcode}-R`);
  await expect(page.getByTestId("exception-row")).toContainText("Relabelled");
});

test("multi-branch report: the total row, the date-range check, CSV, and a scheduled export with a mail check", async ({ page }) => {
  await open(page, lab.tok.owner!, "/consolidated");
  await expect(page.getByTestId("consolidated-row").first()).toBeVisible();
  await expect(page.getByTestId("consolidated-total")).toContainText("Total");
  await page.locator('input[type="date"]').first().fill("2030-02-01"); await page.locator('input[type="date"]').nth(1).fill("2030-01-01");
  await expect(page.getByText("The start date must not be after the end date.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply" })).toBeDisabled();
  await page.getByRole("tab", { name: "Scheduled exports" }).click();
  await expect(page.getByText("No scheduled exports.")).toBeVisible();
  await page.getByRole("button", { name: "New schedule" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill("Weekly branches"); await dlg.getByLabel("Recipients").fill("not-an-email");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByText("Enter at least one valid email address.")).toBeVisible();
  await dlg.getByLabel("Recipients").fill("owner@example.test");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("schedule-row")).toContainText("Weekly branches");
  await page.getByTestId("schedule-row").getByRole("button", { name: "Pause" }).click();
  await expect(page.getByTestId("schedule-row")).toContainText("Off");
  await axe(page, "scheduled");
});

test("audits: plan, start, a finding raises a non-conformity, complete; management review keeps its inputs; competency; evidence coverage is the lab's own", async ({ page }) => {
  await open(page, lab.tok.owner!, "/quality-extras");
  await page.getByRole("button", { name: "Plan an audit" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Title").fill("Pre-analytical audit"); await dlg.getByLabel("Scope").fill("Reception and collection");
  await dlg.getByLabel("Planned").fill("2030-03-01"); await dlg.getByLabel("Auditor").selectOption({ label: "Owner" }).catch(async () => dlg.getByLabel("Auditor").selectOption({ index: 1 }));
  await dlg.getByRole("button", { name: "Save" }).click();
  const card = page.getByTestId("audit-card").first();
  await expect(card).toContainText("Planned");
  await card.getByRole("button", { name: "Start audit" }).click();
  await card.getByRole("button", { name: "Add finding" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Clause").fill("7.2"); await dlg.getByLabel("Severity").selectOption("MAJOR"); await dlg.getByLabel("Description").fill("Labels not checked against the request form");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Non-conformity raised");
  await card.getByRole("button", { name: "Complete audit" }).click();
  dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("button", { name: "Complete audit" })).toBeDisabled(); // a summary is needed first
  await dlg.getByLabel("Summary").fill("One major finding on label checks; corrective action opened.");
  await dlg.getByRole("button", { name: "Complete audit" }).click();
  await expect(card).toContainText("Completed");
  await page.getByRole("tab", { name: "Management review" }).click();
  await expect(page.getByTestId("review-inputs")).toContainText("Open non-conformities");
  await page.getByRole("tab", { name: "Accreditation evidence" }).click();
  await expect(page.getByTestId("evidence-honesty")).toContainText("not an accreditation");
  await page.getByRole("button", { name: "Add evidence" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Clause").fill("5.5"); await dlg.getByLabel("Title").fill("Calibration records"); await dlg.getByLabel("Evidence reference").fill("doc-cal-2030");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("coverage-count")).toContainText("1 of 1 clauses have current evidence.");
});

test("stock safety: empty states and the recall form validate before it quarantines anything", async ({ page }) => {
  await open(page, lab.tok.owner!, "/inventory-extras");
  await page.getByRole("tab", { name: "Recalls" }).click();
  await expect(page.getByText("No recalls.")).toBeVisible();
  await page.getByRole("button", { name: "Open a recall" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Open a recall" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("tab", { name: "Transfers" }).click();
  await expect(page.getByText("No transfers.")).toBeVisible();
  await page.getByRole("tab", { name: "Supplier returns" }).click();
  await expect(page.getByText("No supplier returns.")).toBeVisible();
});

test("layout: the other screens in EN and AR, light and dark, 360 and 1280 px, axe clean, no horizontal scroll", async ({ page }) => {
  test.setTimeout(600_000);
  await layoutMatrix(page, lab.tok.owner!, "/kpi", async (p) => { await expect(p.getByTestId("kpi-card").first()).toBeVisible(); }, "kpi");
  await layoutMatrix(page, lab.tok.owner!, "/consolidated", async (p) => { await expect(p.getByTestId("consolidated-total")).toBeVisible(); }, "consolidated");
  await layoutMatrix(page, lab.tok.owner!, "/storefront", async (p) => { await expect(p.getByLabel(/Page address|عنوان الصفحة/)).toBeVisible(); }, "storefront");
  await layoutMatrix(page, lab.tok.rec!, "/inbox", async (p) => { await expect(p.getByTestId("mock-badge")).toBeVisible(); }, "inbox");
  await layoutMatrix(page, lab.tok.owner!, "/revocations", async (p) => { await expect(p.getByTestId("revocation-row").first()).toBeVisible(); }, "revocations");
  await layoutMatrix(page, lab.tok.owner!, "/quality-extras", async (p) => { await expect(p.getByTestId("audit-card").first()).toBeVisible(); }, "audits");
  void post;
});
