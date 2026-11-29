# Signed release procedure

Goal: a lab PC only ever stages code that a pinned Ed25519 key signed, that is newer than what runs, and whose files match the signed hashes.

## Keys
- One release signing key pair per environment (pilot, production), generated on an offline or HSM-backed machine: `node scripts/release.ts keygen <outDir> <keyId>`. The private key file is mode 0600 and **never** goes into a repository, CI variable, chat or e-mail. Keep at least two custodians and an offline backup.
- The public key is pinned in each lab PC's `gateway.config.json` under `update.trustedKeys` at install time (not downloaded). Key rotation: ship a release signed by the old key that adds the new key id, then retire the old id into `update.revokedKeyIds`.
- Compromise: add the key id to `revokedKeyIds` on every lab PC out of band (the signature of a compromised key proves nothing); issue a new key.

## Build and sign
1. Tag a commit on `main` of `kiorly-lab` after review and green tests (`npm run test:gateway`, `npm run typecheck:gateway`).
2. Copy exactly the runtime files to a clean directory: `apps/gateway/package.json` and `apps/gateway/src/**`. No `node_modules`, no tests, no keys, no config.
3. Bump `version` in `package.json` and `AGENT_VERSION` in `src/cloud/client.ts` together (strictly higher than any installed version; the agent refuses equal or lower).
4. Sign: `node scripts/release.ts sign <releaseDir> <version> <private.pem> <keyId> [stable|pilot] [minimumCurrentVersion]`. This writes `release.json` next to the files: the manifest (product, version, channel, issuedAt, per-file SHA-256 and size, optional minimum current version) and the Ed25519 signature over its canonical JSON.
5. Verify on a second machine with only the public key: `node src/main.ts verify-release <releaseDir>` must print "verified". Also verify that a one-byte change in a file and a downgrade are refused (the test suite does this on every run).
6. Publish the directory (archive) and `release.json` through the normal release channel with the SHA-256 of the archive recorded in the release notes. Do not deploy from this repository's pipeline without the founder's go-ahead (no deploy is part of this change).

## On the lab PC
1. Unpack to a new directory next to the running version. 2. `verify-release <dir>`; any error code (`BAD_SIGNATURE`, `UNKNOWN_KEY`, `KEY_REVOKED`, `NOT_NEWER`, `CURRENT_TOO_OLD`, `FILE_HASH_MISMATCH`, `UNSAFE_PATH`...) means stop and report. 3. Switch the `current` link and restart the service; the queue and credentials are on disk and survive. 4. Check the status page; keep the previous directory for rollback (a rollback is an operator action: the agent itself never accepts an older signed manifest).

## Not built yet
Automatic download and staging, a Windows installer or service, SBOM and reproducible-build checks, hardware-backed key on the lab PC for the queue key, a transparency log for releases. Until then, updates are manual and verified.
