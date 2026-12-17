---
guideId: lab.reception.delivery-status
taskId: lab.report.delivery
persona: reception
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /release
deepLink: /release
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Release a signed report and check its delivery

## 1. What you will do

Hand a signed report to the patient or doctor on a channel the patient agreed to, and see which channels were used.

**Who this is for:** Front-desk staff with release permission. Signing is done by an authorised signatory, not here.

**Result:** The report is released on the chosen channel and the channel badge appears under the report version.

## 2. Where to start

- **Path:** Laboratory › Release
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- The report is already signed. It appears in “Signed, awaiting release”.
- The patient's consent for at least one channel is recorded on the order.
- Permissions needed: `reports.read`, `reports.release`

## 4. Steps

1. Open “Release” in the sidebar.
2. Check “Signed, awaiting release”: find the order number; the badges under it show the channels the patient agreed to.
3. Select “Release”. Only channels the patient consented to can be ticked.
4. In “Release report”: tick the channel to use, for example “Printed report”.
5. Select “Release”.

## 5. When your screen is different

- **If you have permission reports.deliver** (after step 5): Check “Reports”: open the order from its number to see the report versions and the channel badges.
- **If you have permission reports.deliver** (after step 5): Select “Send link”. Choose “Patient” or “Referring doctor”, then press “Send”. Only a secure link is sent, never result values.
- **If not (the patient consented to at least one channel):** A badge “No consent” means no channel can be used. Open the order, tick the channels the patient agreed to under “Result-sharing consent”, press “Save”, then return. Do not tick for the patient without asking them.
- **If the order came from a partner lab:** For an order referred by a partner lab, the channel “Sending laboratory (referral)” is available and sends the results back to the sending lab.
- **If you do not have permission reports.release:** You can see the queue but the “Release” button is hidden. Ask a colleague who can release.

## 6. How you know it worked

- A message “Report released” appears and the order leaves the waiting list.
- On the order page, under “Reports”, the channel badge shows beside the latest version.

## 7. Correct, cancel or reverse

- A released report cannot be taken back by reception. If it went to the wrong person or has an error, tell a signatory: they can ask for a revocation (see the linked guide) and sign a corrected version.
- A failed message can be sent again with “Send link”.

## 8. Common problems

- **What you see:** “The patient has not consented to that channel.”
  - **Likely reason:** The patient has not agreed to that channel.
  - **Safe next step:** Choose a channel that is enabled, or record the patient's consent on the order first.
- **What you see:** “A newer report version exists.”
  - **Likely reason:** A newer version of the report exists.
  - **Safe next step:** Refresh and release the newest version only.
- **What you see:** “The order has no referrer in the directory”
  - **Likely reason:** “Referring doctor” was chosen but the order has no referrer in the directory.
  - **Safe next step:** Choose “Patient” or edit the order to add the referrer.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Release a signed report to the patient](../approver/release-report.md)
- [Take a new lab order](../reception/order-intake.md)

### Questions

**Can I send the result values by message?**

No. The message carries only a secure link to the report.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
