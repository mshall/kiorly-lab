---
guideId: lab.technician.quality-checks
taskId: lab.qc.run
persona: technician
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /qc
deepLink: /qc
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Record a quality-control run and read the result

## 1. What you will do

Record the control value for an instrument and see whether it passed, warned or failed. Clearing a block is a separate step for a person with that permission.

**Who this is for:** Technologists who run controls. Supervisors and signatories can also clear blocks.

**Result:** The run is stored with its result and, on failure, a block is opened so no result can be validated or released under it.

## 2. Where to start

- **Path:** Quality and stock › Quality control
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This task is designed for a desktop or laptop screen. On a phone, ask a colleague at a desk to finish it, or open the same address on a larger screen.

## 3. Before you start

- You ran the control on the instrument and have the number.
- Permissions needed: `qc.read`, `qc.run`

## 4. Steps

1. Open “Quality control” in the sidebar.
2. Select “Levey-Jennings”.
3. Choose the instrument that ran the control in “Instrument”.
4. Choose the control material and level you ran in “Control material”.
5. Type the control value read from the instrument in “Value”.
6. Select “Record QC”.
7. Check “QC blocks”: the result card: “QC passed”, “QC warning” or “QC rejected”. After a failure a block opens and unreleased results go back for a re-run.

## 5. When your screen is different

- **If you have permission qc.clear_block** (after step 7): Select “Clear block”.
- **If you have permission qc.clear_block** (after step 7): Choose a newer passing run for the same instrument and analyte in “Clearing run (passing)”.
- **If you have permission qc.clear_block** (after step 7): Type the corrective action (at least 10 characters) in “Corrective action”.
- **If you do not have permission qc.clear_block:** You record the run and see the blocks, but you cannot clear one. Hand over to a supervisor or signatory with the clearing permission: tell them the instrument, the analyte and the rule shown. The guide ends there.
- **If the latest QC run failed:** After a rejected run do not validate results of that analyte on that instrument. “A documented passing run and sign-off are required to clear a block.”
- **If read-only view:** Without the run permission the value field and “Record QC” are hidden and you can only read the charts.

## 6. How you know it worked

- A new line appears in the run table with the time, value, z score and status.
- The chart adds a point; a rejected run turns the card red and shows the rule that fired.

## 7. Correct, cancel or reverse

- A recorded run is part of the permanent quality record and cannot be edited or deleted. If you typed the wrong value, tell the supervisor and run the control again.

## 8. Common problems

- **What you see:** “This QC lot is retired”
  - **Likely reason:** The control lot you chose is retired.
  - **Safe next step:** Pick the current lot in “Control material”.
- **What you see:** “The clearing run did not pass.”
  - **Likely reason:** The run chosen to clear the block did not pass.
  - **Safe next step:** Record a new control run first, then clear.
- **What you see:** “Document the corrective action (min. 10 characters).”
  - **Likely reason:** The corrective-action note is too short.
  - **Safe next step:** Write at least 10 characters describing what you did.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.

## 9. Related guides

- [Enter results on the worklist and hand them over verified](../technician/worklist-result-entry.md)
- [Review results and validate them medically](../approver/review-validation.md)

### Questions

**Are the QC rules on screen final?**

The screen says the rule set and warning policy await pathologist sign-off. Follow your lab's procedure meanwhile.

**Last verified:** 20a0d8a · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
