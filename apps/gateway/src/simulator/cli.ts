/** `npm run simulate`: stub cloud + gateway + device simulator in one process, on loopback, with a temporary encrypted queue. Synthetic data only. */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Gateway } from "../agent.ts";
import { parseConfig } from "../core/config.ts";
import { generateKey, decodeKey } from "../core/keyprovider.ts";
import { DeviceSimulator } from "./device-simulator.ts";
import { FIXTURES } from "./fixtures.ts";
import { StubCloud } from "./stub-cloud.ts";

const cloud = new StubCloud();
await cloud.start();
cloud.addInstrument("inst-sim", "lab-1", ["SYN-SPEC-1", "SYN-SPEC-2"]);
const gw = cloud.createGateway();
const cfg = parseConfig({ cloud: { baseUrl: cloud.url }, dataDir: await mkdtemp(join(tmpdir(), "kx-gw-sim-")), status: { port: 0 }, listeners: [{ kind: "hl7-mllp", instrumentId: "inst-sim", host: "127.0.0.1", port: 22575 }, { kind: "astm-tcp", instrumentId: "inst-sim", host: "127.0.0.1", port: 22576 }] });
const g = new Gateway(cfg, { key: decodeKey(generateKey()) });
await g.start();
await g.creds.set(gw.id, gw.key);
const hl7 = new DeviceSimulator("127.0.0.1", 22575), astm = new DeviceSimulator("127.0.0.1", 22576);
console.log("HL7 ack:", (await hl7.sendHl7(FIXTURES.hl7Oru())).split("\r")[1]);
console.log("ASTM frames:", (await astm.sendAstm(FIXTURES.astmCbc())).frames);
await new Promise((r) => setTimeout(r, 1500));
console.log("status:", JSON.stringify(g.snapshot(), null, 1));
await g.stop(); await cloud.stop();
process.exit(0);
