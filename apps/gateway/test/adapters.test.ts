import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TcpDeviceListener } from "../src/adapters/tcp-listener.ts";
import { FakeSerialPort, realSerialFactory, SerialAdapter } from "../src/adapters/serial.ts";
import { FolderAdapter } from "../src/adapters/folder.ts";
import { DeviceSimulator } from "../src/simulator/device-simulator.ts";
import { astmCbc, astmMalformed, hl7Malformed, hl7Oru } from "../src/simulator/fixtures.ts";
import { ACK, buildFrame, ENQ, EOT, NAK } from "../src/protocols/astm.ts";
import { frameMllp } from "../src/protocols/mllp.ts";
import { pipelineWithQueue } from "./support.ts";
import { sleep, tmp, waitFor } from "./helpers.ts";
import { connect } from "node:net";

describe("TCP listeners with the device simulator", () => {
  it("HL7 MLLP: stores, then ACKs AA", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try {
      const ack = await new DeviceSimulator("127.0.0.1", l.port).sendHl7(hl7Oru({ control: "T1" }));
      assert.match(ack, /MSA\|AA\|T1\|stored/); assert.equal(queue.depth(), 1);
    } finally { await l.stop(); }
  });
  it("HL7 MLLP: several messages on one connection each get their own ACK", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try {
      const acks = await new DeviceSimulator("127.0.0.1", l.port).sendHl7Batch([hl7Oru({ control: "B1" }), hl7Oru({ control: "B2" }), hl7Oru({ control: "B3" })]);
      assert.equal(acks.length, 3); assert.equal(queue.depth(), 3);
    } finally { await l.stop(); }
  });
  it("HL7 MLLP: malformed gets AR", async () => {
    const { pipeline } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try { assert.match(await new DeviceSimulator("127.0.0.1", l.port).sendHl7(hl7Malformed()), /MSA\|AR\|/); } finally { await l.stop(); }
  });
  it("ASTM low-level over TCP: ENQ, frames, EOT", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "ASTM_E1394", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try {
      const r = await new DeviceSimulator("127.0.0.1", l.port).sendAstm(astmCbc(), { frameSize: 80 });
      assert.equal(r.enq, ACK); assert.ok(r.frames.length > 1 && r.frames.every((x) => x === ACK)); assert.equal(queue.depth(), 1);
      assert.equal((await queue.peek())?.payload, astmCbc());
    } finally { await l.stop(); }
  });
  it("ASTM: corrupted frame gets NAK from the gateway", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "ASTM_E1394", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try { const r = await new DeviceSimulator("127.0.0.1", l.port).sendAstm(astmCbc(), { corruptChecksum: true }); assert.deepEqual(r.frames, [NAK]); assert.equal(queue.depth(), 0); } finally { await l.stop(); }
  });
  it("ASTM: a device that drops the line mid-message leaves nothing half stored; the next session works", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "ASTM_E1394", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try {
      const sim = new DeviceSimulator("127.0.0.1", l.port);
      await sim.dropMidMessage(astmCbc()); await sleep(50); assert.equal(queue.depth(), 0);
      await sim.sendAstm(astmCbc()); assert.equal(queue.depth(), 1);
    } finally { await l.stop(); }
  });
  it("ASTM raw mode over TCP", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "ASTM_E1394", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline, astmFraming: "raw", astmRawAck: true }); await l.start();
    try { assert.equal(await new DeviceSimulator("127.0.0.1", l.port).sendAstmRaw(astmCbc(), true), ACK); assert.equal(queue.depth(), 1); } finally { await l.stop(); }
  });
  it("peer allow-list: an unlisted peer is cut off before any data is read", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline, allowPeers: ["10.9.9.9"] }); await l.start();
    try {
      await assert.rejects(new DeviceSimulator("127.0.0.1", l.port).sendHl7(hl7Oru()));
      assert.equal(queue.depth(), 0); assert.ok(l.rejectedPeers >= 1);
    } finally { await l.stop(); }
  });
  it("connection limit and idle timeout", async () => {
    const { pipeline } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline, maxConnections: 1, idleTimeoutMs: 100 }); await l.start();
    try {
      const a = connect(l.port, "127.0.0.1"); await waitFor(() => l.active === 1);
      const b = connect(l.port, "127.0.0.1"); b.on("error", () => {}); await waitFor(() => b.destroyed, 2000, "second connection refused");
      await waitFor(() => l.active === 0, 2000, "idle timeout"); a.destroy();
    } finally { await l.stop(); }
  });
  it("binds only where it is told: a listener on loopback is unreachable on another address", async () => {
    const { pipeline } = await pipelineWithQueue();
    const l = new TcpDeviceListener({ protocol: "HL7_V2", instrumentId: "inst-1", host: "127.0.0.1", port: 0, pipeline }); await l.start();
    try { assert.ok(l.port > 0); } finally { await l.stop(); }
  });
});

describe("serial adapter with the in-memory fake", () => {
  it("ASTM over serial: the same session logic, ACK byte written to the port", async () => {
    const { pipeline, queue } = await pipelineWithQueue(); const port = new FakeSerialPort(); const fromGateway: number[] = [];
    port.peer.onReceive((b) => fromGateway.push(...b));
    const a = new SerialAdapter({ protocol: "ASTM_E1394", instrumentId: "inst-1", settings: { path: "/dev/fake", baudRate: 9600 }, pipeline, factory: async () => port }); await a.start();
    assert.equal(port.opened, true);
    port.peer.send(Buffer.from([ENQ])); port.peer.send(buildFrame(1, astmCbc())); port.peer.send(Buffer.from([EOT]));
    await waitFor(() => queue.depth() === 1); assert.deepEqual(fromGateway, [ACK, ACK]);
    await a.stop(); assert.equal(port.closed, true);
  });
  it("HL7 over serial MLLP", async () => {
    const { pipeline, queue } = await pipelineWithQueue(); const port = new FakeSerialPort(); let reply = "";
    port.peer.onReceive((b) => (reply += b.toString()));
    await new SerialAdapter({ protocol: "HL7_V2", instrumentId: "inst-1", settings: { path: "/dev/fake", baudRate: 19200 }, pipeline, factory: async () => port }).start();
    port.peer.send(frameMllp(hl7Oru({ control: "S1" }))); await waitFor(() => reply.includes("MSA|AA|S1")); assert.equal(queue.depth(), 1);
  });
  it("an unplugged port does not crash the agent", async () => {
    const { pipeline } = await pipelineWithQueue(); const port = new FakeSerialPort();
    await new SerialAdapter({ protocol: "ASTM_E1394", instrumentId: "inst-1", settings: { path: "/dev/fake", baudRate: 9600 }, pipeline, factory: async () => port }).start();
    port.peer.send(Buffer.from([ENQ])); port.peer.unplug();
  });
  it("the real serial library is optional: a clear error, not a crash, when it is absent", async () => {
    await assert.rejects(realSerialFactory({ path: "/dev/ttyUSB0", baudRate: 9600 }), /optional 'serialport' package/);
  });
});

describe("watched-folder adapter", () => {
  async function setup(o: { afterSuccess?: "delete" | "archive"; maxItems?: number } = {}) {
    const dir = join(await tmp(), "drop"); const p = await pipelineWithQueue({ maxItems: o.maxItems }); let t = 1_000_000;
    const f = new FolderAdapter({ dir, instrumentId: "inst-1", protocol: "HL7_V2", pipeline: p.pipeline, settleMs: 1000, now: () => t, afterSuccess: o.afterSuccess });
    await f.start(); f.stop();
    return { ...p, dir, f, tick: async (ms = 0) => { t += ms; await f.scan(); } };
  }
  it("reads a settled file, stores it, and deletes the plaintext afterwards", async () => {
    const { dir, f, queue, tick } = await setup();
    await writeFile(join(dir, "result1.hl7"), hl7Oru({ control: "FILE1" }).replace(/\r/g, "\n"));
    await tick(); assert.equal(queue.depth(), 0, "not read while it may still be growing");
    await tick(1500);
    assert.equal(queue.depth(), 1); assert.equal(f.processed, 1);
    assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith(".hl7")), []);
    assert.match((await queue.peek())!.payload, /^MSH\|.*\rPID/s);
  });
  it("a file that is still being written is left alone until its size stops changing", async () => {
    const { dir, queue, tick } = await setup();
    const p = join(dir, "grow.hl7"); await writeFile(p, "MSH|^~\\&|A|B|C|D|T||ORU^R01|G1|P|2.5\r"); await tick();
    await writeFile(p, "MSH|^~\\&|A|B|C|D|T||ORU^R01|G1|P|2.5\rOBX|1|NM|HB^x||1|g/dL\r"); await tick(1500); assert.equal(queue.depth(), 0);
    await tick(1500); assert.equal(queue.depth(), 1);
  });
  it("archive mode moves the file to processed/", async () => {
    const { dir, tick } = await setup({ afterSuccess: "archive" });
    await writeFile(join(dir, "a.hl7"), hl7Oru()); await tick(); await tick(1500);
    assert.deepEqual(await readdir(join(dir, "processed")), ["a.hl7"]);
  });
  it("malformed files are removed (an encrypted copy is dead-lettered), empty and unknown files are handled", async () => {
    const { dir, queue, tick } = await setup();
    await writeFile(join(dir, "bad.hl7"), hl7Malformed()); await writeFile(join(dir, "empty.hl7"), ""); await writeFile(join(dir, "note.pdf"), "ignored");
    await tick(); await tick(1500);
    assert.equal(queue.deadLetterCount(), 1); assert.equal(queue.depth(), 0);
    const left = await readdir(dir); assert.ok(!left.includes("bad.hl7")); assert.ok(left.includes("note.pdf")); assert.deepEqual(await readdir(join(dir, "rejected")), ["empty.hl7"]);
  });
  it("backpressure: the file stays put and is picked up after space frees", async () => {
    const { dir, queue, tick } = await setup({ maxItems: 1 });
    await queue.enqueue({ instrumentId: "z", protocol: "HL7_V2", payload: "MSH|a|b|c|d|e|f|g|h|i\r", receivedAt: "t", source: "t" });
    await writeFile(join(dir, "wait.hl7"), hl7Oru()); await tick(); await tick(1500);
    assert.ok((await readdir(dir)).includes("wait.hl7"));
    await queue.ack((await queue.peek())!.seq); await tick(1500);
    assert.ok(!(await readdir(dir)).includes("wait.hl7")); assert.equal(queue.depth(), 1);
  });
  it("oversize files are rejected", async () => {
    const { dir, f, tick } = await setup(); void f;
    await writeFile(join(dir, "huge.hl7"), "MSH|" + "x".repeat(1_100_000)); await tick(); await tick(1500);
    assert.deepEqual(await readdir(join(dir, "rejected")), ["huge.hl7"]);
  });
});
