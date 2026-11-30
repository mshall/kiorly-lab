import { randomUUID } from "node:crypto";
import { signKiorlyRequest } from "@kiorex/contracts";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { API, axe, get, layoutMatrix, open, post, seedLab, type Lab } from "./lx-helpers";

/** Electronic order intake queue: verified and unverified labels, cancel and supersede notices, duplicate warning, reflex authorisation. Private stack, synthetic data. */
test.describe.configure({ mode: "serial" });
let lab: Lab, clinic: { key: string; secret: string }, order1 = "";
const PATH = "/integration/v1/lab-order-events";
const prescriber = { id: "dr_1", name: "Dr Issuer Synthetic", licenceNo: "SYN-LIC-1", licenceVerified: true, profession: "PHYSICIAN", specialty: "Internal medicine" };
const issued = (id: string, version: number, over: Record<string, unknown> = {}, tests: unknown[] = [{ code: "GLU", nameEn: "Fasting glucose" }, { code: "CBC", nameEn: "Complete blood count" }]) => ({
  eventId: `evt_${randomUUID()}`, type: "LabOrderIssued", aggregateType: "LabOrderDocument", aggregateId: id, target: "KIOREX", occurredAt: new Date().toISOString(),
  data: { labOrderId: version === 1 ? id : `${id}:v${version}`, issuerKind: "KIORLY_CLINIC", encounterId: "enc_1", clinicId: "clinic_1", patientRef: `sub_${id}`, version, priority: "ROUTINE", collectionType: "LAB_VISIT", tests, issuedAt: new Date(Date.now() - 60_000).toISOString(), digestSha256: (`d${version}`).repeat(32).slice(0, 64), trustLevel: "PLATFORM_ATTESTED", prescriber, consentToken: "ct_synthetic_001", ...over },
});
const send = async (request: APIRequestContext, e: unknown) => {
  const raw = JSON.stringify(e);
  const signed = signKiorlyRequest({ clientKey: clinic.key, clientSecret: clinic.secret, method: "POST", path: `/api/v1${PATH}`, body: raw });
  const headers: Record<string, string> = { ...signed.headers, "content-type": "application/json" }; delete headers["X-Kiorly-Client-Secret"];
  const res = await request.post(`${API}${PATH}`, { headers, data: raw }); expect(res.ok(), await res.text()).toBeTruthy(); return res.json();
};
const ev = (type: string, id: string, data: Record<string, unknown>) => ({ eventId: `evt_${randomUUID()}`, type, aggregateType: "LabOrderDocument", aggregateId: id, target: "KIOREX", occurredAt: new Date().toISOString(), data: { labOrderId: id, clinicId: "clinic_1", patientRef: `sub_${id}`, version: 1, ...data } });

test.beforeAll(async ({ request }) => {
  lab = await seedLab(request, "eo");
  clinic = await post(request, "/integration-clients", lab.tok.owner!, { source: "KIORLY_CLINIC" });
  await send(request, issued("lo_ok", 1));
  await send(request, issued("lo_unv", 1, { prescriber: { ...prescriber, licenceVerified: false } }));
  await send(request, issued("lo_can", 1)); await send(request, ev("LabOrderCancelled", "lo_can", { reasonCode: "ISSUED_IN_ERROR", cancelledAt: new Date().toISOString() }));
  await send(request, issued("lo_sup", 1)); await send(request, issued("lo_sup", 2, {}, [{ code: "GLU", nameEn: "Fasting glucose" }, { code: "HBA1C", nameEn: "HbA1c" }]));
  await send(request, issued("lo_dup", 1, { patientRef: "sub_lo_ok" }));
  order1 = (await get(request, "/electronic-orders", lab.tok.rec!)).find((o: any) => o.labOrderId === "lo_ok").id;
});

test("queue: verified and unverified prescribers are labelled; cancel, supersede, refused and duplicate notices are shown, never hidden", async ({ page }) => {
  await open(page, lab.tok.rec!, "/intake");
  await expect(page.getByText("The platform's attestation is not a legally recognised signature", { exact: false }).or(page.getByText("not a legally recognised signature").first())).toBeVisible();
  const rows = page.getByTestId("eo-row");
  await expect(rows).toHaveCount(6);
  const ok = rows.filter({ hasText: "lo_ok" });
  await expect(ok.getByTestId("prescriber-label")).toHaveText("Prescriber verified by the issuer");
  await expect(rows.filter({ hasText: "lo_unv" }).getByTestId("prescriber-label")).toHaveText("Prescriber NOT verified");
  await expect(rows.filter({ hasText: "lo_unv" })).toContainText("Refused: the prescriber was not verified");
  await expect(rows.filter({ hasText: "lo_can" })).toContainText("Cancelled by the issuer");
  await expect(rows.filter({ hasText: "lo_sup" }).filter({ hasText: "Replaced by version 2" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "lo_dup" })).toContainText("Possible duplicate");
  await page.getByRole("combobox", { name: "Status" }).selectOption("CANCELLED");
  await expect(rows).toHaveCount(1);
  await axe(page, "intake-queue");
});

test("an unverified or cancelled order cannot be accepted; the notice explains why", async ({ page }) => {
  await open(page, lab.tok.rec!, "/intake");
  await page.getByTestId("eo-row").filter({ hasText: "lo_unv" }).getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("eo-detail")).toContainText("Refused: the prescriber was not verified");
  await expect(page.getByRole("button", { name: "Accept for a patient" })).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "close" }).click();
  await page.getByTestId("eo-row").filter({ hasText: "lo_can" }).getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("eo-detail")).toContainText("The issuer cancelled this order. Do not accept it.");
});

test("accept: two identifiers are required, tests map by code, an order is created and the queue marks it accepted", async ({ page }) => {
  await open(page, lab.tok.rec!, "/intake");
  await page.getByTestId("eo-row").filter({ hasText: "lo_ok" }).getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("eo-detail")).toContainText("Dr Issuer Synthetic");
  await page.getByRole("button", { name: "Accept for a patient" }).click();
  const dlg = page.getByRole("dialog").last();
  await dlg.getByRole("button", { name: "Accept for a patient" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required."); // patient name
  await dlg.getByLabel("Patient name").fill("Electronic Browser Synthetic");
  await dlg.getByRole("textbox", { name: "Phone" }).fill("+201000001199");
  await dlg.getByRole("checkbox", { name: "Phone" }).uncheck();
  await dlg.getByRole("checkbox", { name: "Date of birth" }).uncheck();
  await expect(dlg.getByText("Tick at least two identifiers.")).toBeVisible();
  await dlg.getByRole("checkbox", { name: "Date of birth" }).check();
  await dlg.getByRole("checkbox", { name: "Phone" }).check();
  await dlg.locator('input[type="date"]').fill("1985-02-02");
  await dlg.getByRole("button", { name: "Accept for a patient" }).click();
  await expect(page.getByTestId("eo-row").filter({ hasText: "lo_ok" })).toContainText("Accepted", { timeout: 20_000 });
});

test("duplicate warning has to be confirmed before accepting the second order", async ({ page }) => {
  await open(page, lab.tok.rec!, "/intake");
  await page.getByTestId("eo-row").filter({ hasText: "lo_dup" }).getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("eo-detail")).toContainText("Check this is not a duplicate");
  await page.getByRole("button", { name: "Accept for a patient" }).click();
  await expect(page.getByRole("dialog").last().getByLabel("I checked: this is not a duplicate")).toBeVisible();
});

test("reflex authorisation: a reason and the charge confirmation are required; a different role approves", async ({ page, request }) => {
  const o = await post(request, "/orders", lab.tok.rec!, { patient: { fullName: "Reflex Synthetic", dateOfBirth: "1990-05-10", phone: "+201000009301", sex: "F" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] });
  const num = (await get(request, `/orders/${o.id}`, lab.tok.rec!)).orderNumber;
  await open(page, lab.tok.rec!, "/intake");
  await page.getByRole("tab", { name: "Reflex authorisations" }).click();
  await page.getByLabel("Find the order").fill(num); await page.getByRole("button", { name: "Look up" }).click();
  await expect(page.getByText("No reflex authorisations on this order.")).toBeVisible();
  await page.getByRole("button", { name: "Request authorisation" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Request authorisation" }).click();
  await expect(dlg.getByRole("alert").first()).toContainText("This field is required.");
  await dlg.getByLabel("Test code").fill("CBC"); await dlg.getByLabel("Reason").fill("low haemoglobin seen on the analyzer flag");
  await dlg.getByRole("button", { name: "Request authorisation" }).click();
  await expect(dlg.getByRole("alert").filter({ hasText: "Confirm that the patient was told about the extra charge." })).toBeVisible();
  await dlg.getByLabel("The patient was told about any extra charge.").check();
  await dlg.getByRole("button", { name: "Request authorisation" }).click();
  const row = page.getByTestId("reflex-row").first();
  await expect(row).toContainText("Pending");
  await expect(row.getByRole("button", { name: "Approve" })).toHaveCount(0); // reception cannot validate
  await open(page, lab.tok.sig!, "/intake");
  await page.getByRole("tab", { name: "Reflex authorisations" }).click();
  await page.getByLabel("Find the order").fill(num); await page.getByRole("button", { name: "Look up" }).click();
  await page.getByTestId("reflex-row").first().getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("reflex-row").first()).toContainText("Used"); // approving adds the test to the order, so it shows as used
});

test("layout: EN and AR, light and dark, 360 and 1280 px, axe clean, no horizontal scroll", async ({ page }) => {
  test.setTimeout(300_000);
  await layoutMatrix(page, lab.tok.rec!, "/intake", async (p) => { await expect(p.getByTestId("eo-row").first()).toBeVisible(); }, "intake");
  void order1;
});
