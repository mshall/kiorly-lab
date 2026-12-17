---
guideId: lab.reception.labels-reprints
taskId: lab.specimen.label
persona: reception
product: lab
locale: en
dir: ltr
riskTier: standard
reviewStatus: SOURCE
route: /orders
deepLink: /orders
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Print and reprint specimen labels

## 1. What you will do

Print the barcode labels for an order, or reprint one label for a single specimen.

**Who this is for:** Reception and anyone who can print labels.

**Result:** The labels are printed and each reprint is written to the specimen's chain of custody.

## 2. Where to start

- **Path:** Front desk › Orders
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- The order exists and its specimens have been created.
- A label printer is set up in your browser's print dialog. The label shown on screen is a preview only.
- Permissions needed: `orders.read`, `specimens.read`, `specimens.label`

## 4. Steps

1. Open “Orders” in the sidebar.
2. Type the order number or the patient's name in “Search orders”.
3. Pick the order from the list to open it from “Order”.
4. Select “Specimen labels (barcode + QR)”.
5. Check “Specimen labels (barcode + QR)”: each label shows the patient name, the barcode, a QR code and the accession number.
6. Select “Print”.

## 5. When your screen is different

- **If you have permission specimens.read** (after step 6): Open “Accessioning” in the sidebar. To reprint one label later (for example after a smudge), open the specimen there instead.
- **If you have permission specimens.read** (after step 6): Scan the accession number from the tube in “Scan or type a barcode”, or type it.
- **If you have permission specimens.read** (after step 6): Select “Open”.
- **If you have permission specimens.label** (after step 6): Select “Print label”.
- **If you do not have permission specimens.label:** Without the label permission you can still preview the label but the “Print label” button is hidden. Ask a colleague who can print.
- **If read-only view:** A cancelled or released order still shows its labels for viewing; do not reprint labels for work that is finished.
- **If no connection:** Printing needs the connection because every reprint is recorded in the specimen history. Reconnect first.

## 6. How you know it worked

- The print dialog of your browser opens with the labels.
- For a single reprint, the counter next to “Specimen label” goes up and a new line appears in “Chain of custody”.

## 7. Correct, cancel or reverse

- A printed label cannot be un-printed. Remove the wrong label from the tube and print a new one the same way.
- If a label carries a wrong barcode or belongs to the wrong order, do not write on it: a supervisor corrects it through “Specimen exceptions”.

## 8. Common problems

- **What you see:** “Label preview unavailable.”
  - **Likely reason:** The specimen has no printable label yet.
  - **Safe next step:** Refresh the page. If it stays, tell the lab supervisor; do not hand-write labels.
- **What you see:** “The scanned label does not match this specimen. Processing is blocked.”
  - **Likely reason:** The barcode you scanned is not the one printed for this specimen.
  - **Safe next step:** Stop. Compare the tube with the order on screen and call the supervisor if they differ.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Take a new lab order](../reception/order-intake.md)
- [Identify the patient and collect a specimen in the lab](../collector/collection-in-lab.md)
- [Receive a specimen and start processing](../technician/receive-specimen.md)

### Questions

**Why is there a counter next to the print button?**

It counts how many times this label was printed. Reprints are visible to the supervisor.

**Last verified:** 20a0d8a · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
