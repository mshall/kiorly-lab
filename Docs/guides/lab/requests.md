# Requests from the Lab visual guides (KFB-LAB-RAD)

Product code was not changed. These items block or weaken a guide and need an owner decision. Status labels follow the evidence rules: BUILT, FIXTURE_TESTED, UNVERIFIED.

| # | Request | Why it matters to a guide | Evidence |
|---|---------|---------------------------|----------|
| 1 | No web screen corrects an individual validated or released result. Only report-level revocation (screen `nav.revocations`) and re-signing exist. | The corrections guide (`lab.approver.corrections-revocation`) can only describe the report-level path. A user who expects to edit one value finds no control. | BUILT. Controllers have result correction endpoints without a matching web control (see `matrix/api-actions.generated.json`, no UI row). |
| 2 | Worklist queue tabs append a live count to the label (for example the entry queue shows its name plus a number), so the visible control name is not the bare locale string. | Callout location by exact label text fails for that tab; the guide still names the control by its shipped label. | FIXTURE_TESTED (capture report lists the miss). |
| 3 | The release screen button label did not resolve on the Arabic screen in the capture (`order.release`). | The Arabic release screenshot has one callout fewer than English. | FIXTURE_TESTED (capture report). Likely a state difference in the demo data, not a defect. UNVERIFIED. |
| 4 | French and Spanish are served only for non-held keys; held keys fall back to English at run time. | Guides name controls with the text the screen actually shows, so a fr/es guide can quote an English label for a held key. This is correct but may look inconsistent. | BUILT. `held-keys.json`. |
| 5 | Phone and tablet: only the collector app (`/phleb`) is designed for a phone. Other guides declare "desktop only". | No mobile alternative exists for result entry, validation, signing or release. | BUILT. |
| 6 | The repo engines field asks for Node 26 or later; capture and tests ran on Node 24 without problems. | Anyone reproducing the capture on the pinned engine should re-run it. | FIXTURE_TESTED on Node 24 only. |

Planned, launch-locked or plan-gated actions are kept in a private register that is not committed (`Docs/guides/lab/private/`, git-ignored).
