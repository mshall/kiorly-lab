/**
 * Runs the REAL Lab Gateway agent (apps/gateway, imported, not copied) against a running Lab API: enrol with a one-time code, download the worklist,
 * receive an HL7 result from a simulated device over a real MLLP socket, upload it through the encrypted queue and uploader, download the worklist again.
 * Started by test/gateway-agent.e2e.test.ts as a child process (Node type stripping); prints one JSON line. No secrets are written anywhere but a temp directory.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Gateway } from "../../../gateway/src/agent.ts";
import { CloudClient } from "../../../gateway/src/cloud/client.ts";
import { enrol } from "../../../gateway/src/cloud/enrol.ts";
import { WorklistService } from "../../../gateway/src/cloud/worklist.ts";
import { createLogger } from "../../../gateway/src/core/log.ts";
import { DeviceSimulator } from "../../../gateway/src/simulator/device-simulator.ts";

const arg = JSON.parse(process.argv[2] ?? "{}");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(20); } return false; };

const dir = await mkdtemp(join(tmpdir(), "kx-gw-e2e-"));
const key = randomBytes(32);
const out = {};
let gw;
try {
  gw = new Gateway(
    { cloud: { baseUrl: arg.baseUrl }, dataDir: dir, keySource: "env", status: { host: "127.0.0.1", port: 0 }, logLevel: "error", queue: { maxItems: 100, maxBytes: 10_000_000 }, heartbeatMs: 3_600_000, update: { trustedKeys: {}, revokedKeyIds: [] },
      listeners: [{ kind: "hl7-mllp", instrumentId: arg.instrumentId, host: "127.0.0.1", port: 0 }] },
    { key, log: createLogger({ level: "error", sink: () => {} }), uploaderTuning: { backoff: { baseMs: 10, maxMs: 60 }, idleMs: 20, stoppedMs: 40, blockedRetryMs: 100 } },
  );
  await gw.start();
  const client = new CloudClient({ baseUrl: arg.baseUrl });

  const e = await enrol(client, gw.creds, arg.code);
  out.enrolled = e;
  const creds = await gw.creds.load();
  out.credentialStored = creds?.state === "ACTIVE" && creds.gatewayId === e.gatewayId;
  out.heartbeat = (await client.heartbeat(creds.gatewayId, creds.key)).auth;

  const wl = new WorklistService({ dir: join(dir, "wl"), key, source: { fetch: (id) => client.worklist(creds.gatewayId, creds.key, id) } });
  out.worklistBefore = await wl.refresh(arg.instrumentId);
  out.lookupBefore = (await wl.lookup(arg.instrumentId, arg.barcode)) ?? null;

  const dev = new DeviceSimulator("127.0.0.1", gw.tcp[0].port);
  out.deviceAck = await dev.sendHl7(arg.payload);
  out.drained = await until(() => gw.queue.depth() === 0 && gw.uploader.stats.uploaded > 0, 8000);
  out.uploaded = gw.uploader.stats.uploaded;
  out.uploaderState = gw.uploader.state;

  out.worklistAfter = await wl.refresh(arg.instrumentId);
  out.lookupAfter = (await wl.lookup(arg.instrumentId, arg.barcode)) ?? null;
} catch (err) {
  out.error = `${err.name}: ${err.message}`;
} finally {
  await gw?.stop().catch(() => {});
  await rm(dir, { recursive: true, force: true });
}
process.stdout.write(`RESULT ${JSON.stringify(out)}\n`);
process.exit(0);
