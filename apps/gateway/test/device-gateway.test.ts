import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TcpDeviceListener } from "../src/adapters/tcp-listener.ts";
import { FolderAdapter } from "../src/adapters/folder.ts";
import { pushOrder } from "../src/cloud/order-push.ts";
import { parseConfig, ConfigError } from "../src/core/config.ts";
import { astmQueryAnswer, astmQueryBarcodes, buildOmlO21, hl7QueryBarcode, isAstmQuery } from "../src/protocols/host-query.ts";
import { DeviceSimulator, SimulatedOrderPort } from "../src/simulator/device-simulator.ts";
import type { WorklistEntry } from "../src/cloud/client.ts";
import { pipelineWithQueue } from "./support.ts";
import { tmp } from "./helpers.ts";

/**
 * Lab Device Gateway (real analyzer integration): host query (ASTM Q, HL7 QBP^Q11), orders pushed as OML^O21, the optional POCT1-A adapter and result-file drop.
 * Simulated devices only. Nothing here is evidence that any manufacturer's analyzer works.
 */
const ENTRY: WorklistEntry = { specimenBarcode: "SYN-0001", tests: ["GLU", "CREA"], patientRef: "pt_0123456789abcdef0123", priority: "STAT" };
const lookup = async (bc: string) => (bc === ENTRY.specimenBarcode ? ENTRY : undefined);

describe("host query (orders down to the analyzer by specimen barcode)", () => {
  it("ASTM query parsing: the barcode is the specimen component of Q field 3; a result message is not a query", () => {
    assert.deepEqual(astmQueryBarcodes("H|\\^&\rQ|1|^SYN-0001\\^SYN-0002||^^^ALL\rL|1|N\r"), ["SYN-0001", "SYN-0002"]);
    assert.equal(isAstmQuery("H|\\^&\rQ|1|^SYN-0001\rL|1\r"), true);
    assert.equal(isAstmQuery("H|\\^&\rP|1\rO|1|SYN\rR|1|^^^GLU|90\rL|1\r"), false);
    assert.deepEqual(astmQueryAnswer([]), ["H|\\^&|||KIORLY-GATEWAY|||||||P|1", "L|1|I"], "nothing known: no information");
    assert.match(astmQueryAnswer([ENTRY]).join("\r"), /O\|1\|SYN-0001\|\|\^\^\^GLU\\\^\^\^CREA\|S/);
  });

  it("ASTM E1381: the device asks, the gateway answers from the local worklist as the sender (ENQ, one frame per record, EOT); the query is never queued", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "ASTM_E1394", instrumentId: "astm-1", host: "127.0.0.1", port: 0, pipeline, hostQuery: lookup }); await l.start();
    try {
      const dev = new DeviceSimulator("127.0.0.1", l.port);
      const r = await dev.queryAstm("SYN-0001");
      assert.equal(r.records[0]!.startsWith("H|"), true);
      assert.ok(r.records.some((x) => /^O\|1\|SYN-0001\|\|\^\^\^GLU\\\^\^\^CREA\|S/.test(x)), r.records.join(" / "));
      assert.ok(r.records.some((x) => x.startsWith("P|1||pt_0123456789abcdef0123")), "opaque patient reference only");
      assert.equal(r.records.at(-1), "L|1|N");
      const none = await dev.queryAstm("SYN-UNKNOWN");
      assert.deepEqual(none.records, ["H|\\^&|||KIORLY-GATEWAY|||||||P|1", "L|1|I"]);
      assert.equal(queue.depth(), 0, "a query is not a result: nothing queued, nothing uploaded");
    } finally { await l.stop(); }
  });

  it("ASTM E1381: a frame the device NAKs is retransmitted (NAK then retry), and the answer still arrives complete", async () => {
    const { pipeline } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "ASTM_E1394", instrumentId: "astm-1", host: "127.0.0.1", port: 0, pipeline, hostQuery: lookup }); await l.start();
    try {
      const r = await new DeviceSimulator("127.0.0.1", l.port).queryAstm("SYN-0001", { nakFrames: 2 });
      assert.equal(r.naked, 2);
      assert.equal(r.records.length, 4, r.records.join(" / "));
      assert.equal(r.records[0]!.startsWith("H|"), true, "the NAKed first frame was resent, not skipped");
    } finally { await l.stop(); }
  });

  it("HL7: QBP^Q11 is answered with RSP^K11 (QAK OK with ORC/OBR per test, or NF); the query is never queued", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "hl7-1", host: "127.0.0.1", port: 0, pipeline, hostQuery: lookup }); await l.start();
    try {
      const dev = new DeviceSimulator("127.0.0.1", l.port);
      const ok = await dev.queryHl7("SYN-0001", "Q1");
      assert.match(ok, /RSP\^K11/); assert.match(ok, /MSA\|AA\|Q1/); assert.match(ok, /QAK\|Q1\|OK/);
      assert.match(ok, /OBR\|1\|SYN-0001\|\|GLU\|S/); assert.match(ok, /OBR\|2\|SYN-0001\|\|CREA\|S/);
      assert.match(await dev.queryHl7("SYN-NONE", "Q2"), /QAK\|Q2\|NF/);
      assert.equal(queue.depth(), 0);
      assert.equal(l.queriesAnswered, 2);
      assert.deepEqual(hl7QueryBarcode("MSH|^~\\&|A|B|C|D|1||QRY^Q02|C9|P|2.3\rQRD|20261203|R|I|T9||||SYN-0009^|OTH\r"), { kind: "QRY", barcode: "SYN-0009", control: "C9", queryTag: "T9" });
    } finally { await l.stop(); }
  });

  it("orders pushed as OML^O21 to an analyzer that accepts them; a refusal is reported, never assumed delivered", async () => {
    const port = new SimulatedOrderPort(); await port.start();
    try {
      assert.equal(await pushOrder({ host: "127.0.0.1", port: port.port }, ENTRY, { control: "OML1" }), "AA");
      const m = port.received[0]!;
      assert.match(m, /OML\^O21/); assert.match(m, /SPM\|1\|SYN-0001/); assert.equal((m.match(/^OBR\|/gm) ?? []).length + (m.match(/\rOBR\|/g) ?? []).length >= 2, true);
      assert.ok(!/Synthetic|19\d\d-\d\d/.test(m), "no identity data");
      port.refuse = true;
      assert.equal(await pushOrder({ host: "127.0.0.1", port: port.port }, ENTRY), "AE");
      assert.equal(await pushOrder({ host: "127.0.0.1", port: 1 }, ENTRY, { timeoutMs: 500 }), "NO_REPLY");
      assert.match(buildOmlO21(ENTRY, "X"), /^MSH\|\^~\\&\|KIORLY-GATEWAY\|LAB\|ANALYZER\|LAB\|\d{14}\|\|OML\^O21\^OML_O21\|X\|P\|2\.5\.1\r/);
    } finally { await port.stop(); }
  });
});

describe("POCT1-A (optional adapter, fixture-tested only)", () => {
  const obs = (id: string, spc: string) => `<OBS.R01><HDR><HDR.message_type V="OBS.R01"/><HDR.control_id V="${id}"/></HDR><SVC><SVC.role V="OBS"/><SPC.specimen_id V="${spc}"/><OBS><OBS.observation_id V="GLU"/><OBS.value V="5.4" U="mmol/L"/></OBS></SVC></OBS.R01>`;
  it("hello and observation messages are acknowledged; only OBS.R01 is stored (AA after the durable write); EOT.R01 is answered with END.R01", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "POCT1A", instrumentId: "poct-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try {
      const hel = `<HEL.R01><HDR><HDR.message_type V="HEL.R01"/><HDR.control_id V="H1"/></HDR></HEL.R01>`;
      const eot = `<EOT.R01><HDR><HDR.message_type V="EOT.R01"/><HDR.control_id V="E1"/></HDR></EOT.R01>`;
      const replies = await new DeviceSimulator("127.0.0.1", l.port).sendPoct([hel, obs("O1", "SYN-1"), obs("O2", "SYN-2"), eot], 5);
      assert.match(replies[0]!, /ACK\.type_cd V="AA".*ack_control_id V="H1"/);
      assert.match(replies[1]!, /ACK\.type_cd V="AA".*ack_control_id V="O1"/);
      assert.match(replies[2]!, /ack_control_id V="O2"/);
      assert.match(replies[4]!, /^<END\.R01>/);
      assert.equal(queue.depth(), 2);
      assert.equal((await queue.peek())!.protocol, "POCT1A");
    } finally { await l.stop(); }
  });
  it("a full queue answers AE so the device resends", async () => {
    const { pipeline } = await pipelineWithQueue({ maxItems: 0 });
    const l = new TcpDeviceListener({ protocol: "POCT1A", instrumentId: "poct-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try {
      const [r] = await new DeviceSimulator("127.0.0.1", l.port).sendPoct([obs("O9", "SYN-9")], 1);
      assert.match(r!, /ACK\.type_cd V="AE"/);
    } finally { await l.stop(); }
  });
});

describe("result-file drop (CSV and XML)", () => {
  it("a CSV and an XML export are uploaded byte for byte (no line-ending rewrite); a file without a data row is rejected locally", async () => {
    for (const [protocol, name, body] of [["FILE_CSV", "run1.csv", "Sample ID;Test;Result;Units\nSYN-1;GLU;5,4;mmol/L\n"], ["FILE_XML", "run1.xml", `<results><result specimen="SYN-2" test="GLU" value="88" unit="mg/dL"/></results>`]] as const) {
      const p = await pipelineWithQueue();
      const dir = await tmp();
      let t = 0;
      const f = new FolderAdapter({ dir, instrumentId: "file-1", protocol, pipeline: p.pipeline, settleMs: 10, now: () => t });
      await f.start(); f.stop();
      await writeFile(join(dir, name), body);
      await f.scan(); t += 100; await f.scan();
      assert.equal(p.queue.depth(), 1, protocol);
      assert.equal((await p.queue.peek())!.payload, body, `${protocol}: exact bytes`);
    }
    const p = await pipelineWithQueue();
    assert.equal(await p.pipeline.accept({ instrumentId: "file-1", protocol: "FILE_CSV", payload: "header only", source: "t" }), "REJECTED_MALFORMED");
    assert.equal(await p.pipeline.accept({ instrumentId: "file-1", protocol: "FILE_XML", payload: "not xml", source: "t" }), "REJECTED_MALFORMED");
  });
  it("config: folder accepts FILE_CSV/FILE_XML; poct1a-tcp and hostQuery are validated like the other listeners", () => {
    const base = { cloud: { baseUrl: "https://lab.example/api/v1" }, dataDir: "/var/lib/kx" };
    const c = parseConfig({ ...base, listeners: [{ kind: "folder", instrumentId: "f", protocol: "FILE_CSV", dir: "/srv/exports" }, { kind: "poct1a-tcp", instrumentId: "p", host: "10.0.0.2", port: 5100 }, { kind: "astm-tcp", instrumentId: "a", host: "10.0.0.2", port: 5000, hostQuery: true }], worklist: { refreshMs: 1000, maxAgeMs: 3_600_000 } });
    assert.equal(c.listeners.length, 3);
    assert.deepEqual(c.worklist, { refreshMs: 5000, maxAgeMs: 3_600_000 }, "refresh is never more often than every 5 s");
    assert.throws(() => parseConfig({ ...base, listeners: [{ kind: "poct1a-tcp", instrumentId: "p", host: "0.0.0.0", port: 5100 }] }), ConfigError);
    assert.throws(() => parseConfig({ ...base, listeners: [{ kind: "folder", instrumentId: "f", protocol: "POCT1A", dir: "/x" }] }), ConfigError);
  });
});
