---
guideId: lab.collector.home-collection-route
taskId: lab.homecollection.perform
persona: collector
product: lab
locale: en
dir: ltr
riskTier: clinical
reviewStatus: SOURCE
route: /phleb
deepLink: /phleb
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Collect at a patient's home with the collector app

## 1. What you will do

Follow today's route, check in at the visit, verify the patient, scan every tube and confirm the collection.

**Who this is for:** Collectors who do home visits.

**Result:** The visit is marked collected and its tubes continue to the lab with their labels matched.

## 2. Where to start

- **Path:** Collector app
- **Quick open:** Press Ctrl+Shift+K (Cmd+Shift+K on Mac) to open the screen finder, then type the screen name.
- **On a phone or tablet:** This is the phone screen: open the same address in the phone browser and sign in. Use one hand; the buttons are large.

## 3. Before you start

- The lab has home collection switched on and its plan includes it.
- A visit is assigned to you for today and the printed tube labels are with you.
- Permissions needed: `collection.perform`, `orders.read`
- Lab switches that must be on: `lab.home_collection`
- Plan capability needed: `home_collection`

## 4. Steps

1. Open “Collector app” in the sidebar.
2. Check “Collector route”: today's visits in order; a visit shows its time window, the area and the tests.
3. Select “Start”. Allow location when the phone asks.
4. Select “I've arrived”.
5. Select “Collect”.
6. Scan each tube label, then press “Add” in “Scan every tube label”, or type it.
7. Select “Take photo”. Take a photo of the filled labels. It is stored privately and linked only to this collection.
8. Select “Confirm collection”.

## 5. When your screen is different

- **If the order shows Identity not verified** (after step 5): Tick “Verify two identifiers with the patient”. Tick two identifiers only after comparing each with the patient.
- **If the visit could not be completed** (after step 5): Type what happened (at least 2 characters) in “Reason if visit failed”. Then press “Mark visit failed” instead of the confirm button.
- **If no connection:** The screen keeps working without a connection: the badge shows “Offline” and your actions wait in a queue (“… action(s) waiting to sync”). When the connection returns press “Sync now”. Failed actions can be cleared with “Dismiss failed” only after you told the supervisor.
- **If the switch is on: lab.home_collection and your plan includes home_collection:** While a visit is under way a safety panel shows “I'm OK”, “SOS” and “Leave visit - unsafe”. If you feel unsafe press “Leave visit - unsafe”: it is never counted against you.
- **If the switch is off: lab.home_collection:** When home collection is off for the lab, the route does not load and an error appears. Use the in-lab collection guide.

## 6. How you know it worked

- The visit card turns grey and no longer offers action buttons.
- The order page shows “Label photo on file” when a photo was taken.

## 7. Correct, cancel or reverse

- Before pressing “Confirm collection”, close the window and reopen the visit with “Collect”. After confirming, a collection cannot be reversed: tell the supervisor.

## 8. Common problems

- **What you see:** “A scanned code does not match these tubes.”
  - **Likely reason:** A scanned code does not belong to the tubes of this visit.
  - **Safe next step:** Do not confirm. Check each tube against the list and rescan.
- **What you see:** “Check-in needs your location.”
  - **Likely reason:** The phone did not share its location.
  - **Safe next step:** Allow location in the browser and press the button again.
- **What you see:** “This collection is assigned to someone else.”
  - **Likely reason:** This visit is assigned to another collector.
  - **Safe next step:** Do not take it. Ask the supervisor to reassign.
- **What you see:** “This route is for phlebotomists and collectors. Your role cannot open it.”
  - **Likely reason:** Your role does not include collection routes.
  - **Safe next step:** Ask the lab owner. Do not use another person's account.
- **What you see:** “Your plan does not include this capability.”
  - **Likely reason:** The lab's subscription does not include this capability.
  - **Safe next step:** Ask the lab owner to review the plan. Nothing was saved.

## 9. Related guides

- [Identify the patient and collect a specimen in the lab](../collector/collection-in-lab.md)
- [Hand a collected specimen over for transport](../collector/transport.md)
- [Take a new lab order](../reception/order-intake.md)

### Questions

**Is the patient's address shown in full?**

Sometimes only the district is shown (“Address hidden (district only)”). That is intended.

**Last verified:** 4c12c28 · 2026-12-17

**Feedback:** Something in this guide does not match your screen? Tell your lab owner or the Kiorly support team, and mention the guide name and the version above.
