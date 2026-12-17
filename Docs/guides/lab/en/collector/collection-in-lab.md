---
guideId: lab.collector.collection-in-lab
taskId: lab.specimen.collect
persona: collector
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /accessioning
deepLink: /accessioning
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Identify the patient and collect a specimen in the lab

## 1. What you will do

Match the tube to the order by its label, then mark the specimen as collected.

**Who this is for:** Phlebotomists and collectors working at the lab.

**Result:** The specimen status becomes collected and a line is added to the chain of custody.

## 2. Where to start

- **Path:** Laboratory › Accessioning
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- The order exists and its labels are printed.
- The patient's two identifiers are verified on the order.
- Permissions needed: `specimens.read`, `specimens.collect`

## 4. Steps

1. Open “Accessioning” in the sidebar.
2. Scan the barcode on the tube label, or type the accession number in “Scan or type a barcode”, or type it.
3. Select “Open”.
4. Scan the label of the tube in your hand; it must match the specimen on screen in “Scan the specimen label”, or type it.
5. Type the temperature in °C if your procedure asks for it in “Temperature (°C)”.
6. Select “Mark collected”.

![Real screenshot, demonstration data](../../screens/en/collection-in-lab-collector.annotated.png)

*Real screenshot, demonstration data*
- (1) “Scan or type a barcode”
- (2) “Open”

## 5. When your screen is different

- **If the order shows Identity not verified and you have permission orders.create** (after step 3): Select “Record verification”. Open the order first and tick two identifiers that you compared with the patient.
- **If you have permission specimens.label** (after step 6): Select “Print label”. Only if the label is damaged or missing.
- **If the order shows Identity not verified and you do not have permission orders.create:** If the panel shows “Verify two patient identifiers on the order before collection.” and you cannot verify identity yourself, stop here and hand the patient to a colleague who can. Do not collect before two identifiers are verified.
- **If no connection:** The accessioning screen has no offline mode. If the connection drops, keep the tube with the patient's order slip and repeat from step 1 when it returns. Nothing is recorded before you press “Mark collected”.
- **If you do not have permission specimens.collect:** Without the collect permission the “Mark collected” button does not appear.

## 6. How you know it worked

- The specimen panel shows the status “Collected” or the event “Collected” in “Chain of custody”.
- The next buttons available are “Start transport” or “Receive”.

## 7. Correct, cancel or reverse

- The chain of custody is append-only and cannot be edited (“The chain of custody is append-only and cannot be edited.”). You cannot un-collect a specimen.
- If the tube is wrong or unusable, tell the technician: they reject it with a reason and a new collection is requested.

## 8. Common problems

- **What you see:** “The scanned label does not match this specimen. Processing is blocked.”
  - **Likely reason:** The barcode you scanned does not belong to this specimen.
  - **Safe next step:** Stop. The wrong scan is logged. Compare the tube with the order and the patient's name before scanning again.
- **What you see:** “Verify two patient identifiers first.”
  - **Likely reason:** Identity was not verified on the order.
  - **Safe next step:** Verify two identifiers with the patient, or hand over to someone who can record it.
- **What you see:** “Add the patient's sex and date of birth to their record before taking the specimen.”
  - **Likely reason:** The patient record lacks sex or date of birth.
  - **Safe next step:** Ask reception to complete the record, then continue.
- **What you see:** “That step is not allowed from the current specimen state.”
  - **Likely reason:** The specimen already moved past this step.
  - **Safe next step:** Refresh the panel and read its status before doing anything else.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Hand a collected specimen over for transport](../collector/transport.md)
- [Print and reprint specimen labels](../reception/labels-reprints.md)
- [Collect at a patient's home with the collector app](../collector/home-collection-route.md)
- [Receive a specimen and start processing](../technician/receive-specimen.md)

### Questions

**Do I type the temperature every time?**

Only when your lab procedure requires it. The field is optional on screen.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
