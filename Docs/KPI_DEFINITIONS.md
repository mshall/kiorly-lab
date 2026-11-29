# KPI and SLI definitions (spec section 43)

Generated from `apps/api/src/modules/observability/kpi-definitions.ts`; served live at `GET /ops/sli/definitions`. Values: `GET /ops/sli?windowHours=24`, Prometheus text: `GET /ops/metrics`. Permission `analytics.read`.

**Honesty:** every target is a proposal. No load, soak or synthetic test has been run, so no availability or scalability result is claimed. Source PROCESS means this API process only since it started; NOT_MEASURABLE_HERE means the data lives in another product.

| Id | Indicator | Definition | Source | Proposed target (not validated) |
|---|---|---|---|---|
| order_creation_success | Order creation success rate | Share of POST /orders requests answered without a 5xx in the window. 4xx (validation, consent, identity) are correct refusals, not failures. | PROCESS | 99.5% of requests per 30 days (proposal) |
| appointment_booking_success | Appointment booking success rate | Share of POST /appointments requests answered without a 5xx. | PROCESS | 99.5% (proposal) |
| sample_registration_success | Sample registration success rate | Specimens not rejected at or after receipt, divided by specimens collected in the window (1 minus rejection rate). | DATABASE | set by the laboratory's own quality plan |
| sample_processing_latency | Sample processing latency | Minutes from RECEIVED to PROCESSING_STARTED custody events, median and 90th percentile. | DATABASE | p90 within the laboratory's TAT target per section (proposal) |
| analyzer_integration_availability | Analyzer integration availability | Analyzer messages not FAILED divided by all messages in the window; and the number of gateways not seen for 15 minutes. | DATABASE | 99% of messages parsed (proposal); gateway heartbeat within 5 minutes |
| equipment_communication_errors | Equipment communication errors | FAILED analyzer messages plus gateways with an expired key or no heartbeat for 15 minutes. | DATABASE | 0 unreviewed per day (proposal) |
| result_ingestion_failures | Result ingestion failures | Observations that could not be stored as results: open unmatched-specimen items plus FAILED/PARTIAL messages in the window. | DATABASE | queue cleared within one shift (proposal) |
| result_approval_latency | Result approval latency | Minutes from result entry to medical validation, median and 90th percentile, for results approved in the window. | DATABASE | within the test's TAT target (proposal) |
| report_release_success | Report release success rate | Signed report versions in the window that have at least one release record, divided by signed versions (revoked versions excluded), plus the share of RESULT_READY notifications that were not FAILED. | DATABASE | 98% released within 24 h (proposal) |
| critical_ack_latency | Critical result acknowledgment latency | Minutes from the alert to the read-back acknowledgement, median and 90th percentile, and the share acknowledged inside the rule window without escalation. | DATABASE | within each test's acknowledgement window (default 30 min) |
| failed_critical_notifications | Failed critical notifications | Critical notification attempts that FAILED, and delivery issues still open. | DATABASE | 0 open issues older than 15 minutes (proposal) |
| home_collection_performance | Home collection performance | Home collections COLLECTED divided by those that reached a terminal state (collected, failed, cancelled, aborted unsafe) in the window; counts of each state. | DATABASE | set by the laboratory (proposal 90%) |
| reference_lab_performance | Reference laboratory performance | Hours from DISPATCHED to RECEIVED for send-out and referral manifests in the window, median and 90th percentile. | DATABASE | agreed per partner (proposal) |
| payment_failures | Payment failures | Payments with status FAILED divided by all payments in the window. | DATABASE | below 2% (proposal) |
| settlement_discrepancies | Settlement discrepancies | Differences between the Lab's records and the Kiorex settlement statement. The statement lives in Kiorex; the Lab only displays it. | NOT_MEASURABLE_HERE | 0 unexplained per period (proposal) |
| inventory_discrepancies | Inventory discrepancies | Stock count lines with a non-zero variance in the window. | DATABASE | 0 unexplained (proposal) |
| event_backlog | Event processing backlog | Outbox events not yet SENT, and the age in minutes of the oldest. | DATABASE | oldest pending under 5 minutes (proposal) |
| synchronization_failures | Synchronization failures | Outbox events in FAILED state or retried at least once in the window. | DATABASE | 0 FAILED (proposal) |
| api_availability | API availability | Share of requests in the window answered without a 5xx, as seen by THIS process since it started. Not a fleet or user-perceived availability figure. | PROCESS | 99.9% per 30 days, to be validated with synthetic monitoring (proposal, not measured) |
| api_latency | API latency | p50, p95 and p99 of server-side request duration in the window, as seen by this process. | PROCESS | p95 under 500 ms for reads (proposal, not validated by a load test) |
