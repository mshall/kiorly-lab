---
guideId: lab.technician.receive-specimen
taskId: lab.specimen.receive
persona: technician
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /accessioning
deepLink: /accessioning
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Receive a specimen and start processing

## 1. What you will do

Confirm that the tube in your hand is the specimen on screen, record its arrival and start processing.

**Who this is for:** Laboratory technologists.

**Result:** The specimen shows “Received” and “Processing started” and appears on the worklist.

## 2. Where to start

- **Path:** Laboratory › Accessioning
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- The specimen was collected and, if sent from elsewhere, is “In transit” or “Collected”.
- You have the tube and its label in front of you.
- Permissions needed: `specimens.read`, `specimens.receive`, `specimens.process`

## 4. Steps

1. Open “Accessioning” in the sidebar.
2. Scan the barcode on the tube that just arrived in “Scan or type a barcode”, or type it.
3. Select “Open”.
4. Scan the tube label again; it must match the specimen on screen in “Scan the specimen label”, or type it.
5. Type the temperature at arrival in °C if your procedure asks for it in “Temperature (°C)”.
6. Select “Receive”.
7. Scan the label once more in “Scan the specimen label”, or type it.
8. Select “Start processing”.

## 5. When your screen is different

- **If the tests need more than one tube of the sample** (after step 8): Type the number of aliquots (1 to 20), then press “Make aliquots” in “Aliquots”.
- **If a specimen was rejected:** If the tube is leaking, clotted or unlabelled, do not receive it. Use the rejection guide instead.
- **If you do not have permission specimens.process:** Without the processing permission you can receive but “Start processing” does not appear.
- **If no connection:** No offline mode. Keep the tube in its place on the bench and record it when the connection is back; the time recorded is the time you press the button.

## 6. How you know it worked

- The status changes to “Received”, then “Processing”.
- The custody list gains a line for each step with the time and your name.

## 7. Correct, cancel or reverse

- Custody lines cannot be edited. If you received the wrong tube, tell the supervisor; a wrong barcode or order is fixed only through “Specimen exceptions” with a witness.

## 8. Common problems

- **What you see:** “The scanned label does not match this specimen. Processing is blocked.”
  - **Likely reason:** The scanned label does not match this specimen.
  - **Safe next step:** Processing is blocked on purpose. Check the tube against the order, then scan the right one.
- **What you see:** “That step is not allowed from the current specimen state.”
  - **Likely reason:** That step is not allowed from the current status.
  - **Safe next step:** Refresh and use the buttons that the panel offers now.
- **What you see:** “Not enough sample volume left”
  - **Likely reason:** The aliquots need more volume than is left.
  - **Safe next step:** Make fewer aliquots. If the volume is not enough for the tests, use the rejection guide.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Hand a collected specimen over for transport](../collector/transport.md)
- [Reject a specimen and follow the recollection](../technician/reject-recollect.md)
- [Enter results on the worklist and hand them over verified](../technician/worklist-result-entry.md)

### Questions

**Why do I have to scan twice?**

Each step that moves the specimen is matched to its label. A wrong or missing scan blocks the move and is logged.

**Last verified:** 20a0d8a · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
