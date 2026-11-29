# Report verification v2 (ADR-064)

What a person holding a lab report can check, and what the platform will and will not claim.

## The three things on a report
| On the report | What it is | Public? |
|---|---|---|
| Report id (`rep_...`) | internal id, printed for the lab's own lookups | not accepted by the new routes; the old route still answers (see Legacy) |
| QR code | `https://<lab host>/verify/<ref>`; `ref` is 24 random base64url characters (144 bits), unrelated to any id, carries no data | yes |
| Verification code | `XXXX-XXXX-XXXX-XXXX` (16 Crockford base32 characters, 80 bits), printed under the report id, for people who cannot scan | yes |

## Public API (no auth, throttled, `Cache-Control: no-store`)
| Route | Purpose |
|---|---|
| `GET /api/v1/public/verify/ref/:ref` | `ref` or the typed code (any case, dashes and spaces ignored). Returns `status` (`VALID`, `SUPERSEDED`, `REVOKED`, `INTEGRITY_FAILED`), `valid`, `superseded`, `latestVersion`, `version`, `lab`, `signedAt`, `revokedAt`, `assurance`, `integrity`, `notALegalSignature: true`. Never patient, order or result data, never the hash. |
| `POST /api/v1/public/verify/ref/:ref/document` `{sha256}` | Same fields plus `documentMatches`. The page hashes the PDF in the browser (Web Crypto); the file is never uploaded. |
| `GET /api/v1/public/verify/:reportId` | Legacy route for QR codes printed before this change. Same status fields plus `legacy: true` when the version has no verification record. |

An unknown, malformed or wrong-length reference answers the same `404 VERIFICATION_NOT_FOUND`. Throttle: 30 requests per minute per caller address by default (`REPORT_VERIFY_RATE_PER_MINUTE`), counted in Postgres, then `429`.

## Staff API
`GET /reports/:id/verification` (ref, code, URL, assurance; `reports.read`), `POST /reports/:id/revoke {reason}` (authorised signatory with a licence number, `reports.sign`; reason 10 to 500 characters).

## Assurance levels (never upgraded after the fact)
| Level | Meaning |
|---|---|
| `PLATFORM_ATTESTED` | HMAC-SHA256 over `kxlab-report-v1 | reportId | orgId | orderId | version | contentHash | signedAt`, written in the same transaction as the report version. Shows this platform recorded exactly this version and this document hash. |
| `HASH_ONLY` | A handle exists and the document hash can be compared, but no seal was written (no attestation key when it was signed). |
| `LEGACY_UNATTESTED` | Signed before this change. No verification record; reported as such. Nothing is back-filled. |

None of these is a legally recognised individual signature or an organisational seal, and the page says so. Legal signature providers are a per-country item (L-61, regulatory).

## Configuration
| Variable | Meaning |
|---|---|
| `REPORT_ATTESTATION_KEY` | 32 or more characters. Required in production for attested reports. **No default in production**: without it new reports are `HASH_ONLY`. A dev key is used outside production only. |
| `REPORT_ATTESTATION_KID` | Name of the current key (default `k1`). |
| `REPORT_ATTESTATION_OLD_KEYS` | `kid:key,kid:key` for retired keys. Rotate by setting a new key and a new kid and listing the old pair here; old reports keep verifying. If a retired key is dropped, those reports show `integrity: KEY_UNAVAILABLE`, never "verified". |
| `REPORT_VERIFY_RATE_PER_MINUTE` | Public throttle per address (default 30). |

The key is a secret: set it from the secrets manager at deploy time, never commit it. D-L10 (founder decision) replaces it with a KMS-held key behind the same functions.

## Revocation
Revoke is for a report that must not be relied on (wrong patient, wrong document). It sets `revokedAt` (once, never undone, enforced by a trigger), makes the public answer `REVOKED`, revokes the version's patient links, and refuses release and delivery. The signed PDF and the version stay. The reason is stored on the verification row and kept out of the public answer and the audit meta. A follow-up report goes through the normal correction workflow.

## Revocation events and maker-checker (ADR-066)
- `LabReportRevoked` is enqueued through the outbox with a closed `reasonCode` (`WRONG_PATIENT`, `WRONG_DOCUMENT`, `CLERICAL_ERROR`, `OTHER`); the free text never leaves the lab. Standalone tenants write no outbox rows.
- Default policy: with two or more active signatories a revoke is a **request** that a different authorised signatory approves (`POST /report-revocations/:id/approve`, `/decline`); with one signatory it revokes at once and records an exception flag. Setting `reportRevokeApproval` (owner or director) overrides it. `GET /report-revocations/policy` shows what applies now.

## Known limits
- Kiorex and Clinic must implement `LabReportRevoked` before a copy already released to the vault or imported by a clinic is recalled; the Lab side emits the event.
- The public host is the Lab's own (`PUBLIC_BASE_URL`); the shared `verify.kiorex.com` portal is decision D-L03.
- The verify page is covered by a Playwright spec on a private stack (`apps/web/e2e/verify.spec.ts`, config `playwright.verify.config.ts`).
