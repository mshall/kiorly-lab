---
guideId: lab.approver.authorize-sign
taskId: lab.report.sign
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

# Check a report and sign it

## 1. What you will do

Review the summary of a fully validated order and sign the laboratory report.

**Who this is for:** Authorised signatories with a current licence.

**Result:** The report exists as a signed version and moves to “Signed, awaiting release”.

## 2. Where to start

- **Path:** Laboratory › Release
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This task is designed for a desktop or laptop screen. On a phone, ask a colleague at a desk to finish it, or open the same address on a larger screen.

## 3. Before you start

- Every result of the order is medically validated and quality control covers it. “A report can only be signed when every result is validated, covered by passing QC and signed by an authorised signatory. Each channel needs patient consent.”
- Permissions needed: `reports.read`, `reports.sign`

## 4. Steps

1. Open “Release” in the sidebar.
2. Check “Ready to sign”: find the order; only orders whose results are all validated and covered by passing QC are listed.
3. Select “Sign report”.
4. In “Sign report”: read the summary: the number of results, abnormal values and critical values, then each analyte with its value.
5. Select “Sign report”. This signs with your name and licence (“Signing as …”).

![Real screenshot, demonstration data](../../screens/en/authorize-sign-approver.annotated.png)

*Real screenshot, demonstration data*
- (1) “Ready to sign”
- (2) “Sign report”

## 5. When your screen is different

- **If you do not have permission reports.sign:** Without the signing permission the row shows the badge “Signatory only” instead of the button.
- **If the order shows items that must be completed before signing:** A warning says how many items must be completed before signing (“… item(s) must be completed before signing.”). Open the order, finish them, then sign.
- **If a result is critical:** If a result is critical, the summary counts it. The critical-value acknowledgement is handled in “Critical values”; signing does not replace it.
- **If no connection:** No offline mode: a signature needs the server to check licence and quality control. Retry when connected.

## 6. How you know it worked

- A message “Report signed” appears.
- The order page lists the version with the signing time under “Reports”.

## 7. Correct, cancel or reverse

- A signed report is never deleted. If it must be withdrawn, use the revocation guide; then a corrected report can be signed as a new version.

## 8. Common problems

- **What you see:** “Not every result is validated yet.”
  - **Likely reason:** Not every result is validated yet.
  - **Safe next step:** Open the order and see which items remain.
- **What you see:** “QC coverage is missing, failed or too old.”
  - **Likely reason:** QC coverage is missing, failed or too old.
  - **Safe next step:** Ask the technologist to record a passing control run.
- **What you see:** “Only a signatory with a current licence can do this.”
  - **Likely reason:** Your signatory licence is missing or expired.
  - **Safe next step:** Ask the lab owner to update it in staff settings.
- **What you see:** “Multi-factor authentication is required for your role.”
  - **Likely reason:** Your role needs a second sign-in factor.
  - **Safe next step:** Complete the additional verification, then sign again.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Review results and validate them medically](../approver/review-validation.md)
- [Release a signed report to the patient](../approver/release-report.md)
- [Withdraw a wrong report and sign a corrected one](../approver/corrections-revocation.md)

### Questions

**Can I sign for another signatory?**

No. The signature is recorded with the name and licence of the signed-in person.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
