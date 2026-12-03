/**
 * Lab Device Gateway end to end: runs the REAL gateway agent (apps/gateway, imported, not copied) against a running Lab API through a local proxy that can be
 * switched off (the lab's internet line going down). Simulated devices only: ASTM over TCP with host query, HL7 over MLLP, a CSV result-file drop.
 * Failure paths: a garbled ASTM frame (NAK, the device resends), a duplicate HL7 message, an unknown test code, the gateway offline then catching up.
 * Started by test/device-gateway-flow.e2e.test.ts as a child process (Node type stripping); prints one JSON line. Temp directory only, no secrets kept.
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Gateway } from "../../../gateway/src/agent.ts";
import { CloudClient } from "../../../gateway/src/cloud/client.ts";
import { enrol } from "../../../gateway/src/cloud/enrol.ts";
import { createLogger } from "../../../gateway/src/core/log.ts";
import { DeviceSimulator } from "../../../gateway/src/simulator/device-simulator.ts";

const arg = JSON.parse(process.argv[2] ?? "{}");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(25); } return false; };
const astmResult = (bc, code, value) => `H|\\^&|||SIM-ANALYZER\rP|1\rO|1|${bc}||^^^${code}\rR|1|^^^${code}|${value}|mg/dL||N||F\rL|1|N\r`;
const hl7Result = (bc, code, value, id) => `MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261203101500||ORU^R01|${id}|P|2.5.1\rOBR|1||${bc}|PANEL\rOBX|1|NM|${code}^Test||${value}|mg/dL|70-100|N|||F\r`;

// the lab's internet line: the proxy forwards to the Lab API while up, and drops every connection while down
let up = true;
let forwarded = 0, refused = 0;
const target = new URL(arg.apiOrigin);
const proxy = createServer(async (req, res) => {
  if (!up) { refused++; req.socket.destroy(); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const headers = { ...req.headers }; delete headers.host; delete headers["content-length"];
  const r = await fetch(new URL(req.url, target), { method: req.method, headers, body: body.length ? body : undefined });
  forwarded++;
  res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${proxy.address().port}/api/v1`;

const dir = await mkdtemp(join(tmpdir(), "kx-dgw-e2e-"));
const drop = join(dir, "drop");
const key = randomBytes(32);
const out = {};
let gw;
try {
  gw = new Gateway(
    { cloud: { baseUrl }, dataDir: join(dir, "data"), keySource: "env", status: { host: "127.0.0.1", port: 0 }, logLevel: "error", queue: { maxItems: 100, maxBytes: 10_000_000 }, heartbeatMs: 3_600_000, update: { trustedKeys: {}, revokedKeyIds: [] },
      worklist: { refreshMs: 3_600_000, maxAgeMs: 3_600_000 },
      listeners: [
        { kind: "astm-tcp", instrumentId: arg.astmId, host: "127.0.0.1", port: 0, framing: "lowlevel", hostQuery: true },
        { kind: "hl7-mllp", instrumentId: arg.hl7Id, host: "127.0.0.1", port: 0 },
        { kind: "folder", instrumentId: arg.csvId, protocol: "FILE_CSV", dir: drop },
      ] },
    { key, log: createLogger({ level: "error", sink: () => {} }), uploaderTuning: { backoff: { baseMs: 10, maxMs: 80 }, breakerCooldownMs: 100, idleMs: 20, stoppedMs: 40, blockedRetryMs: 100 } },
  );
  await gw.start();
  const e = await enrol(new CloudClient({ baseUrl }), gw.creds, arg.code);
  out.enrolled = e.gatewayId;
  const creds = await gw.creds.load();
  out.devices = (await gw.client.devices(creds.gatewayId, creds.key)).map((d) => d.id).sort();

  const astm = new DeviceSimulator("127.0.0.1", gw.tcp[0].port);
  const hl7 = new DeviceSimulator("127.0.0.1", gw.tcp[1].port);

  // 1. host query: the analyzer asks for the orders of specimen A by barcode; answered from the local worklist
  await gw.refreshWorklists();
  out.hostQuery = (await astm.queryAstm(arg.a)).records;
  out.hostQueryUnknown = (await astm.queryAstm("SYN-NOT-ORDERED")).records;

  // 2. garbled frame: the gateway NAKs it (bad checksum), the device sends the message again and it is accepted once
  out.garbled = await astm.sendAstm(astmResult(arg.a, "GLU", 92), { corruptChecksum: true });
  out.resent = await astm.sendAstm(astmResult(arg.a, "GLU", 92));

  // 3. duplicate result: the same HL7 message twice; 4. an unknown test code
  const msgB = hl7Result(arg.b, "GLU", 95, "DGB1");
  out.dupFirst = await hl7.sendHl7(msgB);
  out.dupSecond = await hl7.sendHl7(msgB);
  out.unknownCode = await hl7.sendHl7(hl7Result(arg.c, "XYZ-NOT-MAPPED", 1, "DGC1"));
  out.drainedOnline = await until(() => gw.queue.depth() === 0, 10_000);
  out.uploadedOnline = gw.uploader.stats.uploaded;

  // 5. the line goes down: results keep arriving and are acknowledged from the encrypted queue; nothing is lost
  up = false;
  await writeFile(join(drop, "export-d.csv"), `Sample ID;Test;Result;Units\r\n${arg.d};GLU;101,5;mg/dL\r\n`);
  out.offlineAck = await hl7.sendHl7(hl7Result(arg.e, "GLU", 88, "DGE1"));
  out.queuedOffline = await until(() => gw.queue.depth() === 2, 8_000);
  await sleep(400);
  out.retriesWhileOffline = gw.uploader.stats.retries;
  out.depthWhileOffline = gw.queue.depth();
  // worklist refresh fails while offline; the cached worklist still answers a host query
  await gw.refreshWorklists();
  out.hostQueryOffline = (await astm.queryAstm(arg.a)).records.some((r) => r.startsWith("O|"));
  // the line comes back: the agent catches up in order
  up = true;
  out.caughtUp = await until(() => gw.queue.depth() === 0 && gw.uploader.stats.uploaded >= out.uploadedOnline + 2, 15_000);
  out.uploadedTotal = gw.uploader.stats.uploaded;
  out.deadLetters = gw.queue.deadLetterCount();
  out.refusedWhileDown = refused;
  out.status = gw.snapshot().hostQuery;
} catch (err) {
  out.error = `${err.name}: ${err.message}`;
} finally {
  await gw?.stop().catch(() => {});
  proxy.close();
  await rm(dir, { recursive: true, force: true });
}
process.stdout.write(`RESULT ${JSON.stringify(out)}\n`);
process.exit(0);
