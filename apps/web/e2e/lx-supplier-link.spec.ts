import { expect, test } from "@playwright/test";
import { axe, open, post, prefs, seedLab, type Lab } from "./lx-helpers";

/**
 * Supplier order link (contracts 1.45.0, flag lab.supplier_order_link, launch-locked and OFF on this stack). Staff side: the purchase order shows a "Supplier link"
 * action that says links are switched off. Supplier side: a link that is not valid shows a plain message, in English and Arabic, with no patient data, axe clean.
 * The full answer flow (issue, view, accept, change proposal, expired, reused and tampered links) is covered by the API suite supplier-order-link.e2e.
 */
let lab: Lab;
test.beforeAll(async ({ request }) => {
  lab = await seedLab(request, "sup");
  const s = await post(request, "/inventory/suppliers", lab.tok.owner!, { name: "Synthetic Reagents Co", email: "orders@supplier.example" });
  const i = await post(request, "/inventory/items", lab.tok.owner!, { code: "SYN-R1", name: "Synthetic reagent", unit: "box" });
  const po = await post(request, "/inventory/purchase-orders", lab.tok.owner!, { supplierId: s.id, lines: [{ itemId: i.id, qty: 4, unitCost: 10 }] });
  await post(request, `/inventory/purchase-orders/${po.id}/send`, lab.tok.owner!, {});
});

test("staff: a sent order has a Supplier link action; with the flag off it says so and offers nothing to send", async ({ page }) => {
  await open(page, lab.tok.owner!, "/inventory");
  await page.getByRole("tab", { name: "Purchasing" }).click();
  await page.getByTestId("po-supplier-link").first().click();
  const dlg = page.getByTestId("supplier-link-dialog");
  await expect(dlg).toContainText("Order links are switched off");
  await expect(dlg.getByRole("button", { name: "Send link" })).toHaveCount(0);
  await axe(page, "supplier-link-dialog");
});

for (const lang of ["en", "ar"] as const) {
  test(`supplier page (${lang}): an invalid link shows a plain message, no data, axe clean, no horizontal scroll`, async ({ page }) => {
    await prefs(page, lang, "light");
    await page.goto("/supplier-orders/sl1" + "x".repeat(65));
    await expect(page.getByTestId("supplier-order").getByRole("alert")).toContainText(lang === "en" ? "This link is not valid." : "هذا الرابط غير صالح.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await axe(page, `supplier-page-${lang}`);
  });
}
