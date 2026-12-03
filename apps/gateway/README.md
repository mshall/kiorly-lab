# Kiorly Lab Gateway (`apps/gateway`)

Outbound-only agent for a lab PC: terminates analyzer protocols, buffers every message in an AES-256-GCM encrypted local queue, uploads to the Lab API with a per-gateway credential. Decision: `_docs/adr/ADR-091`. Full contract, behaviour tables and operations: `_docs/lab/PRODUCT_AREAS.md`. Threat model: `_docs/lab/PRODUCT_AREAS.md`. Hardware status: `_docs/lab/PRODUCT_AREAS.md` (**`HARDWARE_VALIDATED: none`**; no analyzer has ever been connected; do not claim compatibility with any manufacturer).

Zero runtime npm dependencies. Node 24 or newer runs the TypeScript directly (built-in type stripping). Synthetic data only.

```bash
npm run test -w gateway         # from kiorly-lab/  (also: npm run test:gateway)
npm run typecheck -w gateway
npm run simulate -w gateway     # stub Lab API + gateway + simulated devices on loopback
```

## Layout
| Path | What |
|---|---|
| `src/core` | config validation, logger without PHI, AES-256-GCM `seal`, key providers (env, credential file, OS keychain), ingest pipeline, backoff, circuit breaker |
| `src/queue` | encrypted ordered durable queue, dead letters, backpressure |
| `src/cloud` | HTTP client for ADR-081, request signing, credential store, enrolment, uploader, worklist download |
| `src/protocols` | MLLP decoder and ACKs, ASTM E1381 session state machine (receiver, and sender for host-query answers), host query (ASTM Q, HL7 QBP/RSP, OML^O21), POCT1-A |
| `src/adapters` | TCP listeners (HL7 MLLP, ASTM), serial adapter + `FakeSerialPort` + lazy real serial, watched-folder adapter |
| `src/status` | loopback status page |
| `src/update` | Ed25519 release manifest verification and signing helpers |
| `src/simulator` | device simulator, synthetic fixtures, local stub of the Lab API endpoints, `cli.ts` |
| `scripts/release.ts` | release key generation and signing (release machine only) |
| `deploy/` | Dockerfile, example config, systemd unit |
| `INSTALL.md`, `RELEASE.md` | lab PC install notes, signed release procedure |

## Cloud contract in one screen
Endpoints under the Lab API (ADR-081, ADR-091, ADR-106), all behind the launch-locked flag `lab.device_gateway` (OFF by default):
- `POST /analyzers/gateway/ingest`, body `{ instrumentId, protocol, payload, idempotencyKey }`, where `protocol` is one of `ASTM_E1394`, `HL7_V2`, `FILE_CSV`, `FILE_XML` or `POCT1A`.
- `POST /analyzers/gateway/heartbeat`.
- `POST /analyzers/gateway/enrol`, a one-time code.
- `GET /analyzers/gateway/worklist?instrumentId=` (host query cache).
- `GET /analyzers/gateway/devices` (devices registered in the Lab admin; credentials as references only).

Every request carries `x-gateway-id`, `x-gateway-key` and the signature headers (`x-gateway-timestamp`, `-nonce`, `-signature`). The API **verifies** the signature over method, path without the query string, timestamp, nonce and sha256(body), keyed with sha256(key). The window is 5 minutes and each nonce is single-use. Idempotency key: `kx1:` + SHA-256(instrumentId, NUL, payload).

Host query (ADR-106): an ASTM `Q` record, or an HL7 `QBP^Q11` or `QRY^Q02`, is answered from the encrypted local worklist. A query is never queued or uploaded. `src/cloud/order-push.ts` pushes `OML^O21` to an analyzer that accepts orders. POCT1-A (`poct1a-tcp` listener) is optional and fixture-tested only. Results always arrive in the Lab as preliminary, and a technologist validates them. Vendor checklist: `_docs/lab/LAB_DEVICE_ONBOARDING.md`.

## Commands
```
kiorly-lab-gateway run [--config path]
KIORLY_GATEWAY_ENROL_CODE=... kiorly-lab-gateway enrol       # once the API offers enrolment
KIORLY_GATEWAY_ID=gw-... kiorly-lab-gateway credentials set < key-file
kiorly-lab-gateway credentials stage < new-key-file           # rotation without downtime, agent keeps running
kiorly-lab-gateway dead | dead requeue <seq>                  # dead letters (no payloads shown)
kiorly-lab-gateway verify-release <dir>                       # signature and file hashes; installs nothing
kiorly-lab-gateway keygen                                     # prints a new base64 queue key
```
Run from this directory as `node src/main.ts <command>`. Secrets come from stdin or the environment, never from arguments.

## Rules for contributors
No secrets or real data in the repository. Fixtures are synthetic (`SYN-` ids). Never write that a model or manufacturer is supported. Changes to acknowledgement behaviour (what is ACKed and when) need a test that proves the ACK follows the durable write. TypeScript must be erasable syntax only (no enums, no constructor parameter properties): `npm run typecheck -w gateway` enforces it.
