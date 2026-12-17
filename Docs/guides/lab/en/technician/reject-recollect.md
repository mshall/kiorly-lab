---
guideId: lab.technician.reject-recollect
taskId: lab.specimen.reject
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

# Reject a specimen and follow the recollection

## 1. What you will do

Reject an unusable tube with the right reason and check that a new collection was requested and the patient was told.

**Who this is for:** Technologists and anyone allowed to reject specimens.

**Result:** The specimen is “Rejected”, the reason is recorded, and a recollection request appears in “Recollections”.

## 2. Where to start

- **Path:** Laboratory › Accessioning
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- You looked at the tube and found a real problem. Rejecting is recorded with your name.
- Permissions needed: `specimens.read`, `specimens.reject`

## 4. Steps

1. Open “Accessioning” in the sidebar.
2. Scan the barcode on the tube in “Scan or type a barcode”, or type it.
3. Select “Open”.
4. Choose the reason that matches what you see, for example “Haemolysed”, “Clotted” or “Insufficient volume” in “Reason”.
5. Select “Reject”.

## 5. When your screen is different

- **If you have permission specimens.reject** (after step 5): Open “Storage & transport” in the sidebar.
- **If you have permission specimens.reject** (after step 5): Select “Recollections”. Find the order. The status shows “Requested” until the patient is told.
- **If you have permission specimens.reject** (after step 5): Select “Notify again”.
- **If you do not have permission specimens.reject:** Without the rejection permission the reason list and the “Reject” button are hidden. Tell the supervisor which tube is unusable.
- **If read-only view:** A specimen that is “Stored” or already rejected cannot be rejected again; the reason list is not shown.
- **If the tube may belong to another patient:** If the tube may belong to a different patient, do not relabel or move it. Reject it and collect again (“Mislabelled”).

## 6. How you know it worked

- The custody list shows “Rejected” with the reason you chose.
- The row in “Recollections” lists the order, the reason and the status.

## 7. Correct, cancel or reverse

- A rejection cannot be undone. If it was a mistake, tell the supervisor; a new specimen is collected and the old record stays as history.
- A patient who was not reached can be notified again with “Notify again”.

## 8. Common problems

- **What you see:** “That step is not allowed from the current specimen state.”
  - **Likely reason:** The specimen is in a state that cannot be rejected.
  - **Safe next step:** Refresh and read its status.
- **What you see:** “You do not have permission for this.”
  - **Likely reason:** Your role cannot reject specimens.
  - **Safe next step:** Tell the supervisor; do not try another account.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Receive a specimen and start processing](../technician/receive-specimen.md)
- [Identify the patient and collect a specimen in the lab](../collector/collection-in-lab.md)
- [Take a new lab order](../reception/order-intake.md)

### Questions

**Which reason do I pick if none fits?**

Pick “Other” and tell the supervisor what you saw.

**Last verified:** 20a0d8a · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
