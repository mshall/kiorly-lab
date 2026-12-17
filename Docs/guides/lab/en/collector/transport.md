---
guideId: lab.collector.transport
taskId: lab.specimen.transport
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

# Hand a collected specimen over for transport

## 1. What you will do

Record that a collected tube has left your hands and is on its way to the bench or another place.

**Who this is for:** Collectors and phlebotomists.

**Result:** The specimen shows “Transport started” in its chain of custody.

## 2. Where to start

- **Path:** Laboratory › Accessioning
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- The specimen status is “Collected”.
- Permissions needed: `specimens.read`, `specimens.collect`

## 4. Steps

1. Open “Accessioning” in the sidebar.
2. Scan the barcode on the collected tube in “Scan or type a barcode”, or type it.
3. Select “Open”.
4. Scan the same tube label again in “Scan the specimen label”, or type it.
5. Type the transport temperature in °C if your procedure asks for it in “Temperature (°C)”.
6. Select “Start transport”.

## 5. When your screen is different

- **If you do not have permission specimens.collect:** Without the collect permission the “Start transport” button does not appear.
- **If you have permission manifests.manage:** Shipping several specimens to another branch or a referral lab is done with a manifest, not with this button. See the linked technician guide.
- **If no connection:** No offline mode here. Keep the tube cold or as your procedure says, and record the transport once the connection is back.

## 6. How you know it worked

- The status becomes “In transit”.
- The receiving person now sees “Receive”.

## 7. Correct, cancel or reverse

- A transport record cannot be removed. If the tube was not actually handed over, tell the supervisor so the history can be explained in a note.

## 8. Common problems

- **What you see:** “The scanned label does not match this specimen. Processing is blocked.”
  - **Likely reason:** The scanned label is not this specimen's.
  - **Safe next step:** Stop and compare the tube with the specimen on screen.
- **What you see:** “That step is not allowed from the current specimen state.”
  - **Likely reason:** The specimen is not in the collected state.
  - **Safe next step:** Refresh and read the status first.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Identify the patient and collect a specimen in the lab](../collector/collection-in-lab.md)
- [Receive a specimen and start processing](../technician/receive-specimen.md)
- [Send specimens to another branch or a referral lab](../technician/transport-manifests.md)

### Questions

**Who records that the tube arrived?**

The technician, with “Receive”. See the linked guide.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
