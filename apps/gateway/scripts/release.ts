#!/usr/bin/env node
/**
 * Release tooling (run on the release machine, never on a lab PC):
 *   node scripts/release.ts keygen <outDir> <keyId>         writes <keyId>.private.pem (0600) and <keyId>.public.pem
 *   node scripts/release.ts sign <releaseDir> <version> <privateKeyPem> <keyId> [stable|pilot] [minimumCurrentVersion]
 * `sign` writes <releaseDir>/release.json (the signed manifest). The private key must stay offline or in an HSM; never commit it.
 */
import { generateKeyPairSync } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildManifest, signManifest } from "../src/update/sign.ts";

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "keygen") {
  const [out, id] = a;
  if (!out || !id) throw new Error("usage: keygen <outDir> <keyId>");
  const k = generateKeyPairSync("ed25519");
  await writeFile(join(out, `${id}.private.pem`), k.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  await writeFile(join(out, `${id}.public.pem`), k.publicKey.export({ type: "spki", format: "pem" }));
  console.log(`wrote ${id}.private.pem (keep offline) and ${id}.public.pem (pin in gateway.config.json update.trustedKeys)`);
} else if (cmd === "sign") {
  const [dir, version, keyFile, keyId, channel = "stable", min] = a;
  if (!dir || !version || !keyFile || !keyId) throw new Error("usage: sign <releaseDir> <version> <privateKeyPem> <keyId> [channel] [minimumCurrentVersion]");
  const m = await buildManifest(dir, version, channel === "pilot" ? "pilot" : "stable", { minimumCurrentVersion: min });
  await writeFile(join(dir, "release.json"), JSON.stringify(signManifest(m, await readFile(keyFile, "utf8"), keyId), null, 2));
  console.log(`signed ${m.files.length} files as ${version} (${m.channel}) with key ${keyId}`);
} else throw new Error("commands: keygen, sign");
