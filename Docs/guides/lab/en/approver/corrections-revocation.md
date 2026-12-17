---
guideId: lab.approver.corrections-revocation
taskId: lab.report.revoke
persona: approver
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /revocations
deepLink: /revocations
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Withdraw a wrong report and sign a corrected one

## 1. What you will do

Ask for the revocation of a signed report with a reason, have it decided by the rule your lab uses, and sign the corrected report.

**Who this is for:** Authorised signatories. Individual result corrections are not available on a screen of this app; this guide covers the report-level correction that exists.

**Result:** The wrong report is marked withdrawn: its public check page shows it as revoked. A corrected report can then be signed.

## 2. Where to start

- **Path:** Laboratory › Report revocations
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This task is designed for a desktop or laptop screen. On a phone, ask a colleague at a desk to finish it, or open the same address on a larger screen.

## 3. Before you start

- The report was signed. “A signed report is never deleted. Revoking marks it as withdrawn: the public check page then shows it as revoked, and a corrected report can be signed.”
- Permissions needed: `reports.read`, `reports.sign`

## 4. Steps

1. Open “Report revocations” in the sidebar.
2. Select “Request revocation”.
3. Type the order number of the wrong report, then press “Look up” in “Find the order”.
4. Choose the report version to withdraw in “Report”.
5. Choose “Wrong patient”, “Wrong document”, “Clerical error” or “Other” in “Reason type”.
6. Type what was wrong, in a clear sentence in “Reason”.
7. Select “Request revocation”. Press it again in the confirmation window (“Request revocation of this report?”).

## 5. When your screen is different

- **If the two-person revocation rule applies** (after step 7): Select “Approve”. This is done by a different signatory, not the person who asked. Then confirm with “Approve revocation”.
- **If the two-person revocation rule applies** (after step 7): Select “Decline”. Use it if the report is in fact correct. The report stays valid.
- **If the revocation was approved** (after step 7): Select “Sign report”. Open “Release” or the order page and sign the corrected report as a new version.
- **If the two-person revocation rule applies:** “Two-person rule: a different signatory must approve each revocation.” The request stays “Pending” until the second signatory decides; you will see “A different signatory must decide” next to your own request.
- **If waiting for approval by another person:** While a request is pending, the report remains valid and visible. Do not tell the patient it was withdrawn.
- **If you do not have permission reports.sign:** Without the signing permission the page is read-only: you see the requests but not “Request revocation”.

## 6. How you know it worked

- A message “Revocation requested.” appears and the request shows in the table with its status.
- After approval: “Report revoked.”

## 7. Correct, cancel or reverse

- Before you confirm, press “Cancel”. After the second signatory approves, “The report is withdrawn and its public check page shows it as revoked. This cannot be undone: a corrected report must be signed instead.”

## 8. Common problems

- **What you see:** “A revocation is already requested for this report.”
  - **Likely reason:** A revocation is already waiting for this report.
  - **Safe next step:** Open the existing request in the table instead of making another.
- **What you see:** “A different signatory must approve this.”
  - **Likely reason:** The two-person rule needs a different signatory to decide.
  - **Safe next step:** Ask another signatory to open this page and decide.
- **What you see:** “A reason is required.”
  - **Likely reason:** The reason box is empty.
  - **Safe next step:** Write the reason, then confirm.
- **What you see:** “This report is already revoked.”
  - **Likely reason:** This report was already withdrawn.
  - **Safe next step:** Sign the corrected version from the order page.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Check a report and sign it](../approver/authorize-sign.md)
- [Release a signed report to the patient](../approver/release-report.md)

### Questions

**Is the wrong report deleted?**

“A signed report is never deleted. Revoking marks it as withdrawn: the public check page then shows it as revoked, and a corrected report can be signed.”

**Last verified:** 20a0d8a · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
