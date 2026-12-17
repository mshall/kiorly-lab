---
guideId: lab.reception.order-intake
taskId: lab.order.create
persona: reception
product: lab
locale: en
dir: ltr
riskTier: standard
reviewStatus: SOURCE
route: /orders/new
deepLink: /orders/new
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Take a new lab order

## 1. What you will do

Register a patient, confirm who they are, choose the tests and the consent channels, and create the order.

**Who this is for:** Front-desk staff who can create orders.

**Result:** The order page opens with the order number and a progress bar. The order is ready for specimen collection.

## 2. Where to start

- **Path:** Front desk › Orders › New order
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** On a narrow screen, open the menu button at the top left (top right in Arabic) to see the sidebar.

## 3. Before you start

- You are signed in and can see “Orders” in the sidebar.
- The patient is present with an identity document or phone.
- Permissions needed: `orders.create`, `patients.read`
- Lab switches that must be on: `lab.module`

## 4. Steps

1. Open “Orders” in the sidebar.
2. Select “New order”.
3. Type the patient's name, phone or the last 4 digits of the ID in “Find existing patient”.
4. Tick “Identifiers checked with the patient”. Tick at least two boxes (“Date of birth”, “Phone”, “National ID”) only after you compared each one with the patient in front of you.
5. Type the name or code of the test in “Search”.
6. Tick “Tests”. Tick each test the patient needs. Packages are listed under “Packages”.
7. Choose “Walk-in” or “Referring doctor” in “Source”.
8. Choose ROUTINE, URGENT or STAT (shown exactly like this) in “Priority”.
9. Tick “Result-sharing consent”. Tick only the channels the patient agreed to (for example “Printed report”). Results are released only on these channels.
10. Select “Create order”.

![Real screenshot, demonstration data](../../screens/en/order-intake-reception.annotated.png)

*Real screenshot, demonstration data*
- (1) “Find existing patient”
- (2) “Tests”
- (3) “Source”
- (4) “Priority”
- (5) “Result-sharing consent”
- (6) “Create order”

## 5. When your screen is different

- **If you picked an existing patient** (after step 3): Pick the matching person in the list from “Patient”.
- **If you are registering a new patient and you have permission patients.write** (after step 3): Type the patient's full name in “Full name”.
- **If you are registering a new patient and you have permission patients.write** (after step 3): Type the date of birth in “Date of birth”.
- **If you are registering a new patient and you have permission patients.write** (after step 3): Choose “Female” or “Male” as on the patient's record in “Sex”.
- **If you are registering a new patient and you have permission patients.write** (after step 3): Type the patient's phone number in “Phone”.
- **If you are registering a new patient and you have permission patients.write** (after step 3): Type the national ID if the patient has it in “National ID”.
- **If a selected test needs fasting** (after step 6): Tick “Patient confirmed fasting”.
- **If you have permission referrers.read** (after step 7): Choose the referring doctor from the directory in “Referrer”.
- **If the switch is on: lab.home_collection and your plan includes home_collection** (after step 9): Tick “Home collection”. Then pick the collection date in “Collection date”, one time slot, and type the visit address in “Address”.
- **If you do not have permission orders.create:** Without this permission the “Orders” list opens for viewing only and the “New order” button does not appear. Ask the lab owner; do not use someone else's account.
- **If the switch is off: lab.module:** When the lab module is switched off, a warning badge (“Lab module is OFF: no new orders”) shows in the top bar and new orders are refused.
- **If no connection:** There is no offline mode for order intake. Wait for the connection, then press “Create order”. Nothing is saved before that.

## 6. How you know it worked

- The order page opens and shows the order number and the patient name.
- The progress bar shows “Ordered” as done.

## 7. Correct, cancel or reverse

- Before pressing “Create order”, change any field or use “Change” to pick a different patient.
- After creating, open the order and use “Cancel order” (needs the cancel permission). A reason is recorded. Orders with work in progress cannot be cancelled.

## 8. Common problems

- **What you see:** “Verify two patient identifiers first.”
  - **Likely reason:** Fewer than two identifiers are ticked, or the record lacks a second identifier.
  - **Safe next step:** Add the missing detail to the patient record, compare it with the patient, then tick two boxes.
- **What you see:** “Some test codes are not in your catalogue.”
  - **Likely reason:** A test code is not in this lab's catalogue.
  - **Safe next step:** Remove it and pick the test from the list. Do not retype codes.
- **What you see:** “This may duplicate another order of the same patient. Confirm it is not a duplicate.”
  - **Likely reason:** The same patient already has a very similar order.
  - **Safe next step:** Open the existing order from “Orders” and check it first. Create a new one only if it is truly a new request.
- **What you see:** “This capability is switched off for your lab.”
  - **Likely reason:** The lab turned this capability off.
  - **Safe next step:** Ask the lab owner whether it should be on. Use the normal in-lab route meanwhile.
- **What you see:** “You don't have access to this page”
  - **Likely reason:** Your role does not include this screen.
  - **Safe next step:** Do not try another account. Ask the lab owner to check your role.
- **What you see:** “Your session ended after a period of inactivity. Sign in again.”
  - **Likely reason:** The session ended after a period without activity.
  - **Safe next step:** Sign in again, then check whether your last action was saved before repeating it.

## 9. Related guides

- [Print and reprint specimen labels](../reception/labels-reprints.md)
- [Identify the patient and collect a specimen in the lab](../collector/collection-in-lab.md)
- [Release a signed report and check its delivery](../reception/delivery-status.md)

### Questions

**The patient has no national ID. Can I still create the order?**

Yes, if two other identifiers (for example date of birth and phone) are on the record and you verified both.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
