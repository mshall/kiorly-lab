# Laboratory programme: staff screens (stage 2 web)

For lab staff and for whoever tests or supports the Lab. Everything here is built on the stage 2 APIs (`LAB_ENGINE.md`). Nothing is deployed. All data in tests is synthetic. No real analyzer, WhatsApp account, payment rail or accreditation is involved or claimed.

Every screen follows the Lab design system: English and Arabic (right to left), light and dark, 360 to 1280 px, loading, empty, error and validation states, a confirmation dialog before every high-risk action, and navigation entries that appear only for roles allowed to use them. Arabic text is machine-drafted and needs a native review (NH-LB-067).

## Where things are

| Screen (menu) | Address | Needs (to see it) | What it does |
|---|---|---|---|
| Verification and policy (Network and compliance) | `/compliance` | `dashboard.read`; editing needs `settings.manage` | Facility verification and accreditation, country policy rules, the three participation switches |
| Lab Network (Network and compliance) | `/network` | `dashboard.read`, tabs by `orders.read` and `billing.read` | Partners, offers, quotes, referral orders with custody, results received back (read only), B2B invoices, disputes, settlement |
| Electronic orders (Front desk) | `/intake` | `orders.read` | Orders sent by clinics and doctors, verified and unverified labels, cancel and supersede notices, accept for a patient, reflex authorisation |
| Critical fallback (Laboratory) | `/critical-fallback` | `critical.read`; contacts need `critical.configure`; outage and manual escalation need `critical.ack` | On-call contacts, outage procedure, manual escalation, delivery problems |
| Report revocations (Laboratory) | `/revocations` | `reports.read`; request and decide need `reports.sign` | Request and approve withdrawing a signed report |
| Specimen exceptions (Laboratory) | `/specimen-exceptions` | `specimens.read`; changes need `specimens.exception` | Look up a specimen by global id; relabel or move to another order of the same patient, with witness |
| Devices and gateways (Laboratory) | `/devices` | `qc.read`; keys need `instruments.manage` | Gateway keys (rotate, revoke), device registry with validation badge, unmatched analyzer results |
| Stock safety (Quality and stock) | `/inventory-extras` | `inventory.read`; changes need `inventory.manage` | Opened stability, quarantine, recalls, supplier returns, transfers |
| Audits and competency (Quality and stock) | `/quality-extras` | `quality.read`; changes need `quality.manage` or `quality.log` | Internal audits, management review, competency, accreditation evidence |
| KPI dashboard (Business) | `/kpi` | `analytics.read` | Service indicators with their exact definitions |
| Multi-branch reports (Business) | `/consolidated` | `analytics.read` | One report over all branches, CSV, scheduled exports |
| Storefront (Business) | `/storefront`, public page `/s/<name>` | `dashboard.read`; editing needs `settings.manage` | White-label booking page settings, booking requests, preview |
| Conversations (Business) | `/inbox` | `queue.manage` | WhatsApp-style inbox, MOCK ONLY |

The critical alerts screen (`/critical`) now shows the outage procedure while an outage is declared, and links to the fallback screen.

## How each part behaves

**Facility verification.** The lab enters licence, director and an evidence reference and submits. Two different Kiorex platform reviewers decide through the signed platform route; this screen never approves the lab. "Verified" appears only after both. While the record is under review, verified or suspended it is locked. An accreditation entered here is shown as "claimed by the lab (not verified)" until the platform verifies the certificate, and as expired after its end date. History shows who acted (lab staff, platform reviewer or the expiry sweep).

**Policy rules.** Rules are versioned with effective dates. One person proposes, a different person approves (the proposer sees "a different person must approve"). A retired rule is a proposed version. The lab types its own rules and their source; no Egyptian list is shipped (NH-LB-056).

**Participation switches.** Marketplace, verification network and B2B referral. Turning one on needs a verified facility (and connected mode for the marketplace). Turning one off is always allowed and the dialog explains what stays: records are never deleted, work in progress continues, the audit trail names who turned it off. A connected lab that has never touched the switches keeps its marketplace behaviour (legacy default) and the screen says so.

**Lab Network.** Invite by the other lab's code; only the invited lab accepts. A quote is a frozen snapshot of the partner's offer. A referral needs a quote, the patient's consent and at least one specimen. Receipt is by global specimen id, with a reason per unsuitable specimen. Received results are read only, with the performing lab's name; they are not merged into the sender's patient report. There is no payment rail: the payer records a payment, the issuer confirms it. Disputes are raised by the payer and resolved by the issuer (credit, reject, withdraw).

**Critical fallback.** The existing escalation chain cannot be switched off. Contacts (level 0 is notified at once, 1 and 2 on escalation), an outage record with a written procedure shown to staff, manual escalation logged on an alert (phone call, in person), and failed deliveries. Who is on call is the lab's decision (D-L06).

**Devices.** A gateway key is shown once; rotate gives the old key a grace period; revoke is final. The validation badge shows exactly what was tested: "simulated only", "protocol tested, no instrument was connected", "validated on the physical instrument (evidence reference)" or "not registered". Raising a status needs an evidence reference; "validated on the instrument" needs the owner or director. Unmatched analyzer results are never applied automatically; linking one needs a specimen id and a patient-safety check, dismissing needs a reason.

**Electronic orders.** The label "Prescriber verified by the issuer" or "Prescriber NOT verified" is always shown; an unverified order is refused and cannot be accepted. The platform's attestation is described as not a legally recognised signature. Cancelled and replaced orders stay in the list with a notice. A possible duplicate must be confirmed before accepting. Tests added by an amendment are never created automatically: each needs a reflex authorisation (reason, charge confirmation, approval by someone who can validate results).

**Revocations.** A signed report is never deleted. With two or more signatories a different signatory must approve; otherwise one signatory can revoke and the screen shows the recorded exception.

**KPI dashboard.** Only measured values. An empty window says "no data yet". Process-local figures say they cover this server only. Targets are shown as proposals that no load test has validated (`KPI_DEFINITIONS.md`).

**Storefront and inbox.** The storefront carries the lab's own name and colour, no Kiorex branding, no verification claim; a request is not an order until staff confirm it. The inbox is mock: messages come only from the simulator, free-form replies are blocked 24 hours after the contact's last message, and report links never go through it (NH-LB-061).

## Tests

- Web unit tests (`npm test` in `apps/web`): locale parity (EN and AR), every enum value has text, honest-wording checks, navigation and route checks.
- Browser tests on a private stack (own database `lab_lx_e2e`, API on 3296, web on 5296): `npx playwright test -c playwright.lx.config.ts`. Specs: `lx-facility`, `lx-network`, `lx-critical`, `lx-devices`, `lx-intake`. Each includes EN and AR, light and dark, 360 and 1280 px, axe (serious and critical = 0) and a no-horizontal-scroll check.
- `lx-misc` also covers KPI, storefront (settings, preview, public booking, staff confirmation), inbox (mock), revocation (two signatories), specimen exceptions, multi-branch report and schedules, audits, management review and evidence coverage. Stock safety is covered only by empty states and form validation (no stock items are created in the browser spec).

## Needs from people

See `NEEDS_HUMAN.md` (NH-LB-067): native Arabic review of the new strings; counsel and QA for the verification documents and Egyptian rules; real analyzer validation; who is on call and the outage procedure text; WhatsApp Business setup.
