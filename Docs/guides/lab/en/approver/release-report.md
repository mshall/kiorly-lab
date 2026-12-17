---
guideId: lab.approver.release-report
taskId: lab.report.release
persona: approver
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

# Release a signed report to the patient

## 1. What you will do

Preview the signed PDF and release it on the channels the patient agreed to.

**Who this is for:** Signatories and staff with release permission.

**Result:** The report is released and the channel badges appear on the order.

## 2. Where to start

- **Path:** Laboratory › Release
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This task is designed for a desktop or laptop screen. On a phone, ask a colleague at a desk to finish it, or open the same address on a larger screen.

## 3. Before you start

- The report is signed and listed in “Signed, awaiting release”.
- Consent for at least one channel is recorded.
- Permissions needed: `reports.read`, `reports.release`

## 4. Steps

1. Open “Release” in the sidebar.
2. Check “Signed, awaiting release”: find the order; the badges show the consented channels, or “No consent”.
3. Select “Release”.
4. In “Report preview”: check the PDF preview on the left; use “Download PDF” for a copy.
5. In “Release report”: tick only the channels you need; a greyed channel has no consent.
6. Select “Release”.

![Real screenshot, demonstration data](../../screens/en/release-report-approver.annotated.png)

*Real screenshot, demonstration data*
- (1) “Signed, awaiting release”
- (2) “Release”

## 5. When your screen is different

- **If not (the patient consented to at least one channel):** With “No consent” every channel is greyed and “Release” stays disabled. Ask reception to record the patient's consent on the order. Releasing without consent is not possible.
- **If the order came from a partner lab:** For an order referred by a partner lab the channel “Sending laboratory (referral)” sends the results back to the sending lab.
- **If you do not have permission reports.release:** Without the release permission you can read the list and download the PDF, but “Release” is hidden.
- **If no connection:** No offline mode. Release needs the server to check consent and write the delivery record.

## 6. How you know it worked

- A message “Report released” appears and the row leaves the list.

## 7. Correct, cancel or reverse

- A release cannot be taken back. Use the revocation guide to withdraw a wrong report, then sign a corrected version.

## 8. Common problems

- **What you see:** “The patient has not consented to that channel.”
  - **Likely reason:** The patient has not agreed to that channel.
  - **Safe next step:** Pick an enabled channel or ask reception to record consent.
- **What you see:** “The report preview could not be loaded.”
  - **Likely reason:** The PDF could not be loaded.
  - **Safe next step:** Close and reopen the window. Do not release a report you could not preview.
- **What you see:** “A newer report version exists.”
  - **Likely reason:** A newer version exists.
  - **Safe next step:** Refresh and release the newest version.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Check a report and sign it](../approver/authorize-sign.md)
- [Release a signed report and check its delivery](../reception/delivery-status.md)
- [Withdraw a wrong report and sign a corrected one](../approver/corrections-revocation.md)

### Questions

**Why is a channel greyed?**

“Only channels the patient consented to can be selected.”

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
