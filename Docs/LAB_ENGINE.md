# Laboratory engine additions (stage 2, 30 Nov 2026)

What was added to `kiorly-lab` for the Laboratory programme, where it lives, how it is switched, and what is deliberately not claimed. Decisions: `_docs/adr/ADR-080` to `ADR-090` in the workspace. Nothing here is deployed. Synthetic data only.

| Area | Routes (prefix `/api/v1`) | Switch or default | Not claimed |
|---|---|---|---|
| Report revocation events, maker-checker (ADR-080) | `POST /reports/:id/revoke`, `/report-revocations/*`, `PUT /settings {reportRevokeApproval}` | second signatory by default with 2+ signatories; one signatory revokes and the exception is flagged | consumers (Kiorex, Clinic) must implement `LabReportRevoked` |
| Structured results to the vault (ADR-080) | on release with channel `KIOREX_VAULT` | needs the vault consent reference `vaultConsentToken` on the order | the vault side is not built here |
| Gateway credential, dedupe, unmatched queue, device registry (ADR-081) | `/analyzers/gateway/*`, `/analyzers/gateways`, `/analyzers/unmatched`, `/analyzers/device-models` | per-gateway key, 90 days, rotation grace | no instrument was connected; nothing is `HARDWARE_VALIDATED` |
| Result lifecycle (ADR-082) | `POST /results/:id/entered-in-error`, `/analytes/:id/measuring-ranges`, interval `instrumentId` | no range or instrument interval until a lab enters one | `>limit` reporting not built |
| Critical fallback (ADR-083) | `/critical/on-call`, `/critical-alerts/:id/manual-escalation`, `/critical/outages`, `/critical/delivery-issues` | existing chain unchanged until contacts are added | who is on call is the lab's decision (D-L06) |
| Specimen exceptions, global id (ADR-084) | `/specimens/:id/exception/relabel`, `/reassign`, `/specimens/global/:id` | needs witness and reason | never across patients |
| Indicators (ADR-085) | `GET /ops/sli`, `/ops/sli/definitions`, `/ops/metrics` | `analytics.read` | targets are unvalidated proposals; see `KPI_DEFINITIONS.md` |
| Facility verification, policy, switches (ADR-087) | `/facility`, `/participation`, `/policy/rules`; platform side `/integration/v1/facility/*` | nothing verified without evidence and two reviewers; three switches off for standalone | no Egyptian rule list is shipped (needs counsel) |
| Electronic lab orders (ADR-088) | `POST /integration/v1/lab-order-events`, `/electronic-orders/*`, reflex authorisations | prescriber must be marked verified by the issuer | issuer side is in other repositories |
| Lab Network (ADR-089) | `/network/*` | B2B referral switch on both sides | no payment rail; no merge of received results into the sender's patient report |
| Inventory, quality, AI assist, consolidated reports, storefront, inbox (ADR-090) | `/inventory/*` additions, `/quality/*` additions, `/ai-assist/*`, `/reports/consolidated`, `/scheduled-reports`, `/storefront`, `/public/storefront/*`, `/inbox/*` | AI assist: both `AI_ASSIST_ENABLED=true` and the lab setting; inbox mock only | no model, no real WhatsApp; the staff screens are described in `LAB_STAFF_SCREENS.md` |

## Environment
`AI_ASSIST_ENABLED` (default unset = off). All existing variables unchanged. `REPORT_ATTESTATION_KEY` is still required before deployment (NH-LB-050).

## Migrations (additive, in order)
`20270327` revoke and maker-checker, `20270328` gateway, `20270329` result lifecycle (one unique index loosened), `20270330` critical on-call, `20270331` specimen exceptions, `20270401` facility, policy, switches, `20270402` electronic orders, `20270403` Lab Network, `20270404` P1 extras. Adding enum values and columns only; tenants keep working before and after. Rollback: the previous API ignores the new tables and columns.

## Tests
`npm run test:unit`, `npm run test:e2e` in `apps/api`; `npm test` in `apps/web`; the `/verify` browser spec: `npx playwright test -c playwright.verify.config.ts` (private database `lab_verify_e2e`, ports 3295 and 5295).
