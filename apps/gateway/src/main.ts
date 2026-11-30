#!/usr/bin/env -S node
import { readFile } from "node:fs/promises";
import { parseConfig, ConfigError } from "./core/config.ts";
import { generateKey, KeyUnavailableError, resolveKeyProvider } from "./core/keyprovider.ts";
import { createLogger } from "./core/log.ts";
import { Gateway } from "./agent.ts";
import { CloudClient } from "./cloud/client.ts";
import { CredentialStore } from "./cloud/credentials.ts";
import { enrol } from "./cloud/enrol.ts";
import { checkRelease, UpdateRejected } from "./update/manifest.ts";
import { AGENT_VERSION } from "./cloud/client.ts";
import { EncryptedQueue } from "./queue/encrypted-queue.ts";

async function readStdin(): Promise<string> { let s = ""; for await (const c of process.stdin) s += c; return s.trim(); }
const out = (s: string) => process.stdout.write(s + "\n");

async function main(argv: string[]): Promise<number> {
  const [cmd = "help", ...rest] = argv;
  if (cmd === "help") { out("kiorly-lab-gateway <run|enrol|credentials|dead|verify-release|keygen|version> [--config path]"); return 0; }
  if (cmd === "version") { out(AGENT_VERSION); return 0; }
  if (cmd === "keygen") { out(generateKey()); return 0; } // provision into KIORLY_GATEWAY_QUEUE_KEY or the OS keychain; never store beside the data
  const ci = rest.indexOf("--config");
  const cfgPath = (ci >= 0 ? rest[ci + 1] : undefined) ?? process.env.KIORLY_GATEWAY_CONFIG ?? "gateway.config.json";
  const cfg = parseConfig(JSON.parse(await readFile(cfgPath, "utf8")));
  const log = createLogger({ level: cfg.logLevel });
  const key = await resolveKeyProvider(cfg.keySource).getKey();
  const creds = new CredentialStore(cfg.dataDir, key);
  const sub = rest.find((a) => !a.startsWith("--") && a !== cfgPath);

  switch (cmd) {
    case "run": {
      const g = new Gateway(cfg, { key, log });
      await g.start();
      const stop = async () => { await g.stop(); process.exit(0); };
      process.on("SIGINT", stop); process.on("SIGTERM", stop);
      return -1; // keep running
    }
    case "enrol": { // the one-time code comes from stdin or KIORLY_GATEWAY_ENROL_CODE, never argv (visible in process lists)
      const code = process.env.KIORLY_GATEWAY_ENROL_CODE ?? (await readStdin());
      const r = await enrol(new CloudClient({ baseUrl: cfg.cloud.baseUrl }), creds, code);
      out(`enrolled gateway ${r.gatewayId}`);
      return 0;
    }
    case "credentials": { // `set`: id from KIORLY_GATEWAY_ID, key from stdin. `stage`: new key from stdin (rotation without downtime).
      const k = await readStdin();
      if (!k.startsWith("kxg_")) throw new Error("not a gateway key");
      if (sub === "set") { const id = process.env.KIORLY_GATEWAY_ID; if (!id) throw new Error("KIORLY_GATEWAY_ID is not set"); await creds.set(id, k); out("credential stored"); return 0; }
      if (sub === "stage") { await creds.stageNext(k); out("new key staged; the running agent switches over by itself"); return 0; }
      throw new Error("credentials set|stage");
    }
    case "dead": {
      const q = new EncryptedQueue({ dir: cfg.dataDir, key });
      await q.init();
      if (sub === "requeue") { const seq = Number(rest[rest.indexOf("requeue") + 1]); await q.requeueDead(seq); out(`requeued ${seq}`); return 0; }
      for (const d of await q.listDead()) out(`${d.seq}\t${d.deadAt}\t${d.entry.instrumentId}\t${d.reason}`); // no payloads
      return 0;
    }
    case "verify-release": {
      const dir = rest.find((a) => !a.startsWith("--") && a !== cfgPath) as string;
      const env = JSON.parse(await readFile(`${dir}/release.json`, "utf8"));
      const m = await checkRelease(dir, env, { trustedKeys: cfg.update.trustedKeys, revokedKeyIds: cfg.update.revokedKeyIds, currentVersion: AGENT_VERSION });
      out(`release ${m.version} verified (${m.files.length} files). Nothing was installed.`);
      return 0;
    }
  }
  throw new Error(`unknown command ${cmd}`);
}

main(process.argv.slice(2)).then((c) => { if (c >= 0) process.exit(c); }, (e) => {
  const known = e instanceof ConfigError || e instanceof KeyUnavailableError || e instanceof UpdateRejected;
  process.stderr.write(`${known ? (e as Error).name + ": " : ""}${(e as Error).message}\n`);
  process.exit(known ? 2 : 1);
});
