---
guideId: lab.technician.transport-manifests
taskId: lab.manifest.manage
persona: technician
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /storage
deepLink: /storage
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Send specimens to another branch or a referral lab

## 1. What you will do

Make a transport manifest of stored specimens, dispatch it, follow it and record what arrived.

**Who this is for:** Technologists and supervisors who manage manifests.

**Result:** The manifest moves from “Draft” to “Dispatched” and, at the destination, to “Received”. Anything missing is flagged.

## 2. Where to start

- **Path:** Laboratory › Storage & transport
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- The specimens are stored (“Stored”).
- You know the courier and the destination.
- Permissions needed: `specimens.read`, `manifests.manage`

## 4. Steps

1. Open “Storage & transport” in the sidebar.
2. Select “Transport”.
3. Select “New manifest”.
4. Choose “Between branches” or “Send-out” in “Kind”.
5. Type the courier's name in “Courier”.
6. Tick “Specimens”. Tick each stored specimen to ship. A specimen already on an open manifest cannot be added.
7. Select “Save”.
8. Select “Dispatch”.

## 5. When your screen is different

- **If the manifest kind is Between branches** (after step 4): Choose the destination branch in “Destination branch”.
- **If the manifest kind is Send-out** (after step 4): Type the name of the referral lab in “Referral lab / destination”.
- **If the manifest is dispatched or in transit** (after step 8): Select “Tracking event”. Choose “Picked up”, “In transit”, “Delayed”, “Delivered” or “Note”.
- **If the manifest is dispatched or in transit** (after step 8): Scan each barcode that arrived, one per line, then press “Receive” in “Scanned barcodes”, or type it.
- **If the manifest is still a draft:** A draft manifest can still be cancelled with “Cancel” before dispatch.
- **If you do not have permission manifests.manage:** Without the manifest permission you can read the “Transport” tab but the buttons do not appear.
- **If no connection:** No offline mode. Print or note the specimen list before the courier leaves and enter the manifest when you are back online.

## 6. How you know it worked

- The manifest appears in the table with its number and the status “Dispatched”.
- A tracking line is added for every event you record.

## 7. Correct, cancel or reverse

- Only a “Draft” manifest can be cancelled, with “Cancel”. After dispatch, record “Delayed” or “Note” and tell the supervisor.

## 8. Common problems

- **What you see:** “Enter the courier first”
  - **Likely reason:** The courier field is empty.
  - **Safe next step:** Type the courier's name, then save.
- **What you see:** “A specimen is already on an open manifest”
  - **Likely reason:** A chosen specimen is already on an open manifest.
  - **Safe next step:** Untick it, or finish the other manifest first.
- **What you see:** “A scanned barcode is not on this manifest”
  - **Likely reason:** A scanned barcode is not on this manifest.
  - **Safe next step:** Remove it from the list and check the tube; do not receive it here.
- **What you see:** “Choose a different destination branch”
  - **Likely reason:** The destination branch is the same as the sender.
  - **Safe next step:** Choose a different destination.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Hand a collected specimen over for transport](../collector/transport.md)
- [Receive a specimen and start processing](../technician/receive-specimen.md)

### Questions

**Do I need a manifest for one tube to another desk in the same lab?**

No. Use “Start transport” on the specimen panel.

**Last verified:** 20a0d8a · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
