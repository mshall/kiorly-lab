# Installing the gateway on a lab PC

Notes for a pilot, not a certified installer. **Not tested on any lab PC yet.** Nothing here has been run outside developer machines.

## Prerequisites
- Node 24 or newer (from the OS package manager or nodejs.org; patch it with the OS). No `npm install` is needed for the agent; `npm i serialport` only if a serial analyzer is connected.
- A dedicated non-administrator service account with write access to one data directory (queue, dead letters, credentials), mode 0700.
- Full-disk encryption enabled; time synchronisation on (signed requests use a 5 minute window once the API verifies them); a UPS is advised.
- Firewall: **outbound** HTTPS (443) to the Lab API host only; **inbound** only from each analyzer's address to its listener port on the analyzer-network interface; nothing inbound from the internet; nothing for the status page (loopback only).
- A gateway credential from the Lab app (the analyzer gateways section of the Lab web app): id and key are shown once. Or an enrolment code once the API offers `enrol`.

## Steps
1. Verify the release (see `RELEASE.md`): `node src/main.ts verify-release <unpacked-dir>`; unpack only a verified release to `/opt/kiorly-lab-gateway/<version>` and point `current` at it.
2. Create the queue key on the lab PC (once): `node src/main.ts keygen` and store it where only the service account can read it:
   - Linux: a root-owned 0400 file loaded by systemd `LoadCredential` (see `deploy/kiorly-lab-gateway.service`), or the libsecret keychain entry `service=kiorly-lab-gateway account=queue-key`.
   - macOS: Keychain generic password service `kiorly-lab-gateway`, account `queue-key`.
   - Windows: the keychain provider is not supported; put the key in a file readable only by the service account (NTFS ACL) and set `KIORLY_GATEWAY_QUEUE_KEY_FILE`. A service wrapper (for example NSSM or WinSW) is needed; not tested.
   **Back the key up separately from the data**: without it the queue and credentials cannot be read (by design).
3. Copy `deploy/gateway.config.example.json` to `/etc/kiorly-gateway/gateway.config.json`, set `cloud.baseUrl` (https), `dataDir`, one listener per instrument with the instrument id from the Lab app, the analyzer-network address (not `0.0.0.0`) and, where the analyzer has a fixed address, `allowPeers`. Pin the release public key in `update.trustedKeys`.
4. Store the credential: `KIORLY_GATEWAY_ID=<id> node src/main.ts credentials set --config ... < keyfile` (then delete the key file), or enrol with a code.
5. Start the service. Open `http://127.0.0.1:8787/` on the PC: uploader state must read IDLE or UPLOADING; no attention banner.
6. Point the analyzer's host interface at `<lab-pc-ip>:<port>` using the vendor's own procedure. Run the vendor's test procedure and keep the written result: this is the evidence the device registry needs (`PROTOCOL_TESTED` or `HARDWARE_VALIDATED` are set in the Lab app by a person, never by software).
7. Check in the Lab app: the gateway's last-seen time moves; a test message appears in analyzer messages; an unknown barcode lands in the unmatched queue.

## Containers
`docker build -f deploy/Dockerfile -t kiorly-lab-gateway:dev .` from this directory. Mount `/data` (writable volume) and `/config/gateway.config.json` (read-only), pass the key with a secret file and `KIORLY_GATEWAY_QUEUE_KEY_FILE`. Publish only the analyzer listener ports, bound to the analyzer-network address, with `-p <lab-ip>:2575:2575`. The status page listens on loopback inside the container; to read it, use `docker exec ... node -e "fetch('http://127.0.0.1:8787/status.json')..."` or `--network host` on a host that has no other exposure. Serial devices need `--device`. The image has not been built or run in this change.

## Day two
- Rotate the credential every 90 days or on suspicion: see `_docs/lab/PRODUCT_AREAS.md` section 4.
- Dead letters: `dead` lists them; fix the cause in the Lab app (for example register the instrument) then `dead requeue <seq>`.
- Queue growing: the status page shows depth and the uploader's message; the most common causes are a revoked or expired credential and an unreachable cloud. Data is kept either way.
- Never copy `dataDir` to another machine without the key plan; never put the key in the same backup as the data.
