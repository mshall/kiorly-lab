# Kiorly Lab Gateway (`apps/gateway`)

Outbound-only agent for a lab PC: terminates analyzer protocols, buffers every message in an AES-256-GCM encrypted local queue, uploads to the Lab API with a per-gateway credential. Decision: `_docs/adr/ADR-091`. Full contract, behaviour tables and operations: `_docs/lab/LAB_GATEWAY.md`. Threat model: `_docs/lab/LAB_GATEWAY_THREAT_MODEL.md`. Hardware status: `_docs/lab/LAB_HARDWARE_COMPATIBILITY.md` (**`HARDWARE_VALIDATED: none`**; no analyzer has ever been connected; do not claim compatibility with any manufacturer).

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
| `src/protocols` | MLLP decoder and ACKs, ASTM E1381 session state machine |
| `src/adapters` | TCP listeners (HL7 MLLP, ASTM), serial adapter + `FakeSerialPort` + lazy real serial, watched-folder adapter |
| `src/status` | loopback status page |
| `src/update` | Ed25519 release manifest verification and signing helpers |
| `src/simulator` | device simulator, synthetic fixtures, local stub of the Lab API endpoints, `cli.ts` |
| `scripts/release.ts` | release key generation and signing (release machine only) |
| `deploy/` | Dockerfile, example config, systemd unit |
| `INSTALL.md`, `RELEASE.md` | lab PC install notes, signed release procedure |

## Cloud contract in one screen
Uses the existing endpoints `POST /analyzers/gateway/ingest` and `/heartbeat` (ADR-081, headers `x-gateway-id`, `x-gateway-key`, body `{ instrumentId, protocol, payload, idempotencyKey }`). Idempotency key: `kx1:` + SHA-256(instrumentId, NUL, payload). Additive signature headers (`x-gateway-timestamp`, `-nonce`, `-signature`) are sent and ignored by today's API. **Proposed, not in the API:** `POST /analyzers/gateway/enrol` (one-time code) and `GET /analyzers/gateway/worklist`; the local stub implements both. Details and response handling: `_docs/lab/LAB_GATEWAY.md` section 3.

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
