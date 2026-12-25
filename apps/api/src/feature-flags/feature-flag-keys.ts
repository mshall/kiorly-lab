/** Flag catalogue for Kiorly Lab (KX-08 §09). All ship ON; OFF => 403 FEATURE_DISABLED {key,scope}. */
export type FlagClass = "Module" | "AI" | "Integration" | "Launch-locked";

export interface FlagDefinition {
  key: string;
  cls: FlagClass;
  dependsOn: string[];
  /** ADR-024: effective only with gate evidence (ADR-101 added the first launch-locked Lab flag, lab.comms_via_hub). */
  launchLocked: boolean;
  offBehaviour: string;
  /** SP-5: new product flags ship enabled by default, with owner metadata. */
  defaultEnabled: boolean;
  owner: string;
}

export const FLAG_DEFINITIONS: readonly FlagDefinition[] = [
  { key: "lab.module", cls: "Module", dependsOn: [], launchLocked: false, offBehaviour: "No new sign-ups; existing tenants read-only with export" , defaultEnabled: true, owner: "lab" },
  { key: "lab.analyzer_interfaces", cls: "Integration", dependsOn: ["lab.module"], launchLocked: false, offBehaviour: "Manual entry with dual control" , defaultEnabled: true, owner: "lab" },
  { key: "lab.home_collection", cls: "Module", dependsOn: ["lab.module"], launchLocked: false, offBehaviour: "Walk-in collection only" , defaultEnabled: true, owner: "lab" },
  { key: "lab.kiorly_bookings", cls: "Module", dependsOn: ["lab.module"], launchLocked: false, offBehaviour: "Not bookable from Kiorly" , defaultEnabled: true, owner: "lab" },
  // ADR-101 (contracts 1.28.0): launch-locked, so effectively OFF until Kiorly marks the gate satisfied. The Kiorly-owned ingress flag is listed because the Lab flag depends on it.
  { key: "kiorly.comms_ingress", cls: "Launch-locked", dependsOn: [], launchLocked: true, offBehaviour: "The hub refuses product requests; the Lab keeps its existing senders" , defaultEnabled: true, owner: "lab" },
  { key: "lab.comms_via_hub", cls: "Launch-locked", dependsOn: ["kiorly.comms_ingress"], launchLocked: true, offBehaviour: "Lab sends through its existing messaging adapter (unchanged); critical-value escalation is local either way" , defaultEnabled: true, owner: "lab" },
  // G-P1-07 (contracts 1.37.0): launch-locked until PDPL counsel and a consumer that acts on Lab merges.
  // Real analyzer integration (contracts 1.41.0): the Lab Device Gateway endpoints; launch-locked until per-model hardware validation at a pilot lab.
  { key: "lab.device_gateway", cls: "Launch-locked", dependsOn: ["lab.analyzer_interfaces"], launchLocked: true, offBehaviour: "Gateway endpoints answer 403 FEATURE_DISABLED; manual entry or the per-instrument bridge as today" , defaultEnabled: true, owner: "lab" },
  // Supplier order link (contracts 1.45.0): launch-locked until the hub template renders the link and the public page host is set.
  { key: "lab.supplier_order_link", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "Purchase orders are marked sent as today; no link is issued and the public order page answers FEATURE_DISABLED" , defaultEnabled: true, owner: "lab" },
  { key: "lab.kiorly_pay", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "No new payment goes through Kiorly Pay; mock mode works as today and real mode refuses new pay links and renewal charges (KIORLY_PAY_DISABLED); Kiorly Pay history stays serviceable" , defaultEnabled: true, owner: "lab" },
  // OB-27 / OB-28 (contracts 1.75.0): staff credential register (gates the regulated acts) and its events; launch-locked, OFF.
  { key: "lab.credential_register", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "Staff credentials are not recorded or checked; report release, sign-off and result validation work exactly as before" , defaultEnabled: true, owner: "lab" },
  { key: "lab.credential_events", cls: "Launch-locked", dependsOn: ["lab.credential_register"], launchLocked: true, offBehaviour: "No credential events leave the Lab" , defaultEnabled: true, owner: "lab" },
  { key: "lab.identity_events", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "The Lab registry merges patients as today and publishes nothing about it" , defaultEnabled: true, owner: "lab" },
  /** Contracts 1.88.0 catalogue entry; the Lab does not emit ResultReviewed yet, so nothing is gated by it. */
  { key: "lab.continuity_events", cls: "Launch-locked", dependsOn: [], launchLocked: true, offBehaviour: "No ResultReviewed event is sent by the Lab" , defaultEnabled: true, owner: "lab" },
];

/**
 * Lab flags proposed to the shared catalogue but not yet in it (a test pins FLAG_DEFINITIONS to @kiorly/contracts flags/catalogue.json). Each is
 * launch-locked, so it stays OFF until the Kiorly snapshot marks its gate satisfied; it moves into FLAG_DEFINITIONS when the catalogue lists it.
 * TODO(contracts): add `lab.insurance_claims` (Launch-locked, depends lab.module) and LAB to InsuranceClaimStateChanged.product (proposal in
 * Docs/NEEDS_HUMAN.md, E34).
 */
export const PENDING_CATALOGUE_FLAGS: readonly FlagDefinition[] = [
  { key: "lab.financial_intelligence", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "Shared Financial Intelligence and Action Center routes answer 403 FEATURE_DISABLED; the daily detector job does nothing" , defaultEnabled: true, owner: "lab" },
  { key: "lab.reagent_reorder_drafts", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "The reorder-draft route answers 403 FEATURE_DISABLED; stock, purchase orders and reorder levels work as today" , defaultEnabled: true, owner: "lab" },
  { key: "lab.quality_findings", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "The Control Tower omits quality findings (qualityFindings.enabled is false); QC, calibration and quality records work as today" , defaultEnabled: true, owner: "lab" },
  { key: "lab.insurance_claims", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "Insurance routes answer 403 FEATURE_DISABLED; B2B and insurance accounts (coverage percent, payer settlements) work as today" , defaultEnabled: true, owner: "lab" },
  /** ADR-110 Final Closure: evaluate-only marketplace acquisition scaffold; launch-locked OFF; never sends. */
  { key: "lab.marketplace_acquisition", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "No Kiorly marketplace invitation eligibility evaluate after local patient create; registration never blocked" , defaultEnabled: true, owner: "lab" },
  /** PASSPORT_SCALE_01 ps-09: branded public page /p/:slug. Not yet in the shared catalogue; launch-locked, OFF until the control plane marks the gate satisfied (never by migration). */
  { key: "lab.passport_portal", cls: "Launch-locked", dependsOn: ["lab.module"], launchLocked: true, offBehaviour: "The staff routes answer 403 FEATURE_DISABLED and every public page answers the same 404 as an unknown slug; storefront and booking work as today" , defaultEnabled: true, owner: "lab" },
  /** KIORLY_I18N_FR_ES (contracts 1.91.0 catalogue rows platform.i18n_fr / platform.i18n_es): MACHINE_DRAFT languages, Launch-locked, default OFF. TODO(contracts): move into FLAG_DEFINITIONS once the vendored contracts package is 1.91.0. */
  { key: "platform.i18n_fr", cls: "Launch-locked", dependsOn: [], launchLocked: true, offBehaviour: "French is not offered in the language menu and no French wording is served; Arabic and English work as today" , defaultEnabled: true, owner: "lab" },
  { key: "platform.i18n_es", cls: "Launch-locked", dependsOn: [], launchLocked: true, offBehaviour: "Spanish is not offered in the language menu and no Spanish wording is served; Arabic and English work as today" , defaultEnabled: true, owner: "lab" },
  /** W436 (follow-up of W404): KUXF kill switches the staff app reads from the bootstrap `flags` map (contracts 2.15.0 / 2.17.0 catalogue rows are not in the pinned 2.0.0 contract). Module, default ON, no lock, no gate. Move into FLAG_DEFINITIONS when the pinned contracts carry them. */
  { key: "kuxf.deep_links", cls: "Module", dependsOn: [], launchLocked: false, offBehaviour: "Apps that adopted the shared deep-link resolver open Home for incoming open links (the sign-in redirect keeps its own handling); in-app navigation and notification taps are unchanged" , defaultEnabled: true, owner: "lab" },
  { key: "kuxf.barcode", cls: "Module", dependsOn: [], launchLocked: false, offBehaviour: "Camera and hardware scanning is unavailable and the scan control falls back to typing the code; QR images, GS1 parsing and code routing keep working; no data is hidden or removed" , defaultEnabled: true, owner: "lab" },
  { key: "kuxf.offline", cls: "Module", dependsOn: [], launchLocked: false, offBehaviour: "Apps that adopted the shared offline saving accept no new offline write, draft or read-cache entry and show the online-only message; writes already stored on the device still replay and nothing is discarded" , defaultEnabled: true, owner: "lab" },
  { key: "kuxf.wallet", cls: "Module", dependsOn: [], launchLocked: false, offBehaviour: "Add-to-wallet entry is hidden and the app shows the in-app code; passes already in the wallet and stored data are never discarded" , defaultEnabled: true, owner: "lab" },
  { key: "kuxf.nfc", cls: "Module", dependsOn: [], launchLocked: false, offBehaviour: "NFC read entry is hidden and manual entry remains available; stored handles and data are never discarded" , defaultEnabled: true, owner: "lab" },
];
export const EVALUATED_FLAG_DEFINITIONS: readonly FlagDefinition[] = [...FLAG_DEFINITIONS, ...PENDING_CATALOGUE_FLAGS];

/** KUXF kill switches the staff app reads from `GET /mobile/bootstrap` `flags` (absent or true = ON, only an explicit false switches a capability off). */
export const KUXF_KILL_SWITCH_KEYS = ["kuxf.deep_links", "kuxf.barcode", "kuxf.offline", "kuxf.wallet", "kuxf.nfc"] as const;

export const FLAG_KEYS = FLAG_DEFINITIONS.map((f) => f.key);
export type FlagKey = string;
export const isKnownFlagKey = (key: string): boolean => FLAG_KEYS.includes(key);

/** Flags the web console needs state for. */
export const FEATURE_FLAG_KEYS_FOR_UI: readonly string[] = [...FLAG_KEYS, ...PENDING_CATALOGUE_FLAGS.filter((f) => f.key.startsWith("platform.i18n_")).map((f) => f.key)];

/**
 * Control-plane entitlement keys that are NOT (yet) in the shared flag catalogue of @kiorly/contracts (flags/catalogue.json), so they are kept out of
 * FLAG_DEFINITIONS (a test pins that list to the contract). They are evaluated from the same Kiorly snapshot (global/market/org OFF) by
 * FeatureFlagsService.evaluateEntitlement. TODO(contracts): add `mobile_staff_app` (class Module, no deps, not launch-locked) for each product.
 */
export const ENTITLEMENT_KEYS = ["mobile_staff_app", "growth.provider_links"] as const;
/**
 * `growth.provider_links` (GRW-P4-B1) is the Clinic's flag key (catalogue product kiorly-clinic). The shared catalogue has no kiorly-lab row for it yet, and
 * a test pins this file's FLAG_DEFINITIONS to the catalogue, so it is evaluated like `mobile_staff_app`: same snapshot layers, default ON.
 * TODO(contracts): add a kiorly-lab row (class Module, depends lab.module, not launch-locked); then it moves into FLAG_DEFINITIONS.
 */
