/**
 * E50 SLO definitions per route class (Phase 0). Each class has an availability SLO (share of requests not answered with a 5xx) and a latency SLO
 * (P95 under 500 ms, expressed as: at least 95% of requests complete within 500 ms). The result-release SLO is measured from the database.
 * ALL targets are engineering proposals; none has been validated by a load or soak test (ADR-085, spec section 43). They are not availability claims.
 */
export interface RouteClass { id: string; title: string; match: (key: string) => boolean; availabilityTarget: number }

const WRITE = /^(POST|PUT|PATCH|DELETE) /;
const CLINICAL = /^[A-Z]+ \/(orders|specimens|results|reports|qc|analyzers\/(?!ingest|gateway)|critical|collections|home-collections|samples|patients|electronic-orders)/;
const BILLING = /^[A-Z]+ \/(invoices|payments|billing|finance|expenses|cash-closes|reconciliation|refunds|b2b-accounts|price-lists|statements|exports)/;
const MACHINE = /^[A-Z]+ \/(integration\/v1|kiorex-connect|analyzers\/(ingest|gateway)|webhooks|feature-flags)/;
const PUBLIC = /^[A-Z]+ \/public\//;
const EXCLUDED = /^[A-Z]+ \/(health|ops)(\/|$)/;

/** Order matters: the first matching class owns the route. */
export const ROUTE_CLASSES: RouteClass[] = [
  { id: "machine_api", title: "Machine API (Kiorly, Clinic, analyzers, webhooks)", match: (k) => MACHINE.test(k), availabilityTarget: 0.999 },
  { id: "public_links", title: "Patient and public links (reports, verify, storefront)", match: (k) => PUBLIC.test(k), availabilityTarget: 0.995 },
  { id: "clinical_write", title: "Clinical writes (orders, specimens, results, reports, QC)", match: (k) => CLINICAL.test(k) && WRITE.test(k), availabilityTarget: 0.999 },
  { id: "clinical_read", title: "Clinical reads", match: (k) => CLINICAL.test(k), availabilityTarget: 0.999 },
  { id: "billing", title: "Billing, finance, reconciliation, exports", match: (k) => BILLING.test(k), availabilityTarget: 0.995 },
  { id: "other", title: "Everything else (settings, admin, analytics, auth)", match: (k) => !EXCLUDED.test(k), availabilityTarget: 0.99 },
];
export const classOf = (key: string): string | null => ROUTE_CLASSES.find((c) => c.match(key))?.id ?? null;
export const LATENCY_THRESHOLD_MS = 500;
export const LATENCY_TARGET = 0.95;
/** Release-of-results turnaround: a signed report should be released within this many minutes, for at least this share of reports. */
export const RELEASE_TAT = { minutes: 60, target: 0.95, defaultWindowHours: 24 } as const;
