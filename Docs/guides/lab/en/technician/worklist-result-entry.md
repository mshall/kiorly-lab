---
guideId: lab.technician.worklist-result-entry
taskId: lab.result.enter
persona: technician
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /worklist
deepLink: /worklist
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Enter results on the worklist and hand them over verified

## 1. What you will do

Enter or confirm results for specimens in processing and finish with technical validation. The guide ends there: medical validation and signing belong to an authorised signatory.

**Who this is for:** Laboratory technologists.

**Result:** Each result shows “Tech validated” and moves to the medical validation queue of the signatory.

## 2. Where to start

- **Path:** Laboratory › Worklist
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This task is designed for a desktop or laptop screen. On a phone, ask a colleague at a desk to finish it, or open the same address on a larger screen.

## 3. Before you start

- The specimen is in “Processing”. If the worklist says “No specimens in processing. Start processing in Accessioning.”, start processing in “Accessioning” first.
- A passing QC run covers the instrument today. “Results are covered by the latest QC run; an open QC block makes validation and release impossible.”
- Permissions needed: `results.read`, `results.enter`, `results.tech_validate`
- Lab switches that must be on: `lab.module`

## 4. Steps

1. Open “Worklist” in the sidebar.
2. Choose the instrument you are working on in “Instrument”.
3. Choose your bench section, if you only work one in “Section”.
4. Select “To enter”. This shows only the specimens that wait for a value. “To confirm” and “To validate” show the other queues.
5. Type the value read from the instrument or the printout, for the right analyte row in “Value”.
6. Select “Enter”.

![Real screenshot, demonstration data](../../screens/en/worklist-result-entry-technician.annotated.png)

*Real screenshot, demonstration data*
- (1) “Instrument”
- (2) “Section”
- (3) “Value”
- (4) “Enter”
- (5) “Technical validation”

## 5. When your screen is different

- **If a manual result waits for its second entry and you have permission results.second_entry** (after step 6): Type the same value again, typed by a different person in “Re-key value”. The second person signs in with their own account. Then press “Confirm”.
- **If you have permission results.tech_validate** (after step 6): Select “Technical validation”.
- **If you have permission results.rerun** (after step 6): Select “Rerun”. Use only when a value must be measured again. Give the reason in “Reason”.
- **If a result failed the delta check** (after step 6): Check “Review delta check”: a link “Review delta check” means the value changed a lot from the patient's previous result; it goes to the validation screen.
- **If a QC block is open:** While a QC block is open for the analyte, validation and release are impossible. Stop and tell the supervisor; see the quality-checks guide.
- **If the analyte takes a list of allowed values:** For analytes with allowed values the field is a list: pick the value, do not type free text.
- **If analyzer interfaces are switched on:** When analyzer interfaces are on, instrument results arrive by themselves. The button “Run on simulated analyzer” is for practice with simulated values only.
- **If read-only view:** Without the entry permission the rows show no value field. You can read the worklist only.

## 6. How you know it worked

- The value appears with its flag and a status badge. A manual result shows “Awaiting second entry” until the second person confirms.
- After validation a toast shows how many results were validated, and the row shows “Tech validated”.

## 7. Correct, cancel or reverse

- A wrong value that is not yet released is not edited: use “Rerun” with a reason, and the first result is sent back. Released results are corrected by a signatory, not rerun.

## 8. Common problems

- **What you see:** “A different person must confirm the entry.”
  - **Likely reason:** The same person typed the first and the second entry.
  - **Safe next step:** Ask a colleague to sign in and re-key the value.
- **What you see:** “The re-keyed value does not match. Check the source.”
  - **Likely reason:** The second value is different from the first.
  - **Safe next step:** Check the instrument printout and re-key; do not copy the first value.
- **What you see:** “Scan and start processing the specimen first.”
  - **Likely reason:** The specimen is not in processing.
  - **Safe next step:** Go to “Accessioning”, scan and start processing.
- **What you see:** “That value is not on the analyte's scale”
  - **Likely reason:** The value is not on the analyte's list.
  - **Safe next step:** Pick one of the offered values.
- **What you see:** “A QC block is open for this analyte and instrument.”
  - **Likely reason:** A quality-control block is open for this analyte and instrument.
  - **Safe next step:** Stop validating. Tell the supervisor; only a person with the clearing permission can lift it after a passing run.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Record a quality-control run and read the result](../technician/quality-checks.md)
- [Review results and validate them medically](../approver/review-validation.md)
- [Receive a specimen and start processing](../technician/receive-specimen.md)

### Questions

**Why can I not validate a manual result right away?**

Manual entries need a second person to re-key the value (dual control) before technical validation.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
