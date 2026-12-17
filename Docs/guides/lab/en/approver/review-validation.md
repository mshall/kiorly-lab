---
guideId: lab.approver.review-validation
taskId: lab.result.medical-validate
persona: approver
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /validation
deepLink: /validation
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Review results and validate them medically

## 1. What you will do

Read the technically validated results and give them medical validation, which is the step before signing.

**Who this is for:** Authorised signatories with a current licence.

**Result:** The results show “Validated” and the order becomes ready to sign.

## 2. Where to start

- **Path:** Laboratory › Validation
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This task is designed for a desktop or laptop screen. On a phone, ask a colleague at a desk to finish it, or open the same address on a larger screen.

## 3. Before you start

- Results are technically validated and appear in the “Medical validation” tab.
- Your licence number is recorded and not expired.
- Permissions needed: `results.read`, `results.medical_validate`

## 4. Steps

1. Open “Validation” in the sidebar.
2. Select “Medical validation”.
3. Check “Medical validation”: the rows show the order, the patient, the analyte, the value with its flag, the reference range and the source badge; a red row is critical.
4. Tick “N of … selected”. Tick the boxes of the results you reviewed, or tick the top box to select all.
5. Select “Medically validate (N)”.

## 5. When your screen is different

- **If you are on the order page instead** (after step 5): Select “Medical validation”. Alternative: open the order from its number and use this button to validate all its technically validated results at once.
- **If you do not have permission results.medical_validate:** Without the signatory permission the page shows “Medical validation requires an authorised signatory with a recorded licence number.” and no validate button.
- **If a QC block is open:** Results under an open QC block cannot be validated. Open “Quality control”, read the block and ask the person who can clear it. “A documented passing run and sign-off are required to clear a block.”
- **If a result is critical:** A critical value is flagged in the header (“… critical value(s) in this queue”). Acknowledging it is a separate action in “Critical values”.
- **If waiting for approval by another person:** A manual result without its second entry shows “Awaiting second entry”; it cannot be selected until a second person confirms it.

## 6. How you know it worked

- A message shows how many results were validated and how many were refused (“… validated, … refused”).
- The list no longer shows the validated rows.

## 7. Correct, cancel or reverse

- Medical validation cannot be undone from this screen. If a validated result is wrong, tell the technologist and do not sign: a correction follows the lab's procedure.

## 8. Common problems

- **What you see:** “Only a signatory with a current licence can do this.”
  - **Likely reason:** Your signatory licence is missing or expired.
  - **Safe next step:** Ask the lab owner to record the renewed licence in staff settings. Do not validate with someone else's account.
- **What you see:** “Quality control blocks this report.”
  - **Likely reason:** Quality control blocks these results.
  - **Safe next step:** Wait for the block to be cleared with a passing run.
- **What you see:** “Large change from the previous result: review and acknowledge.”
  - **Likely reason:** A large change from the previous result was not yet reviewed by the technologist.
  - **Safe next step:** Send it back to the technologist to review and acknowledge.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Enter results on the worklist and hand them over verified](../technician/worklist-result-entry.md)
- [Check a report and sign it](../approver/authorize-sign.md)
- [Release a signed report to the patient](../approver/release-report.md)

### Questions

**Can I validate part of an order?**

Yes. Tick only the results you reviewed. The order cannot be signed until every result is validated.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
