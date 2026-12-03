import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildPoctAck, parsePoct1a, parseResultCsv, parseResultXml } from "./file-parsers";
import { parseDeviceMessage } from "./device-message";
import { ParseError } from "./parsers";

/** Lab Device Gateway parsers (synthetic fixtures only; no vendor format is claimed). */
describe("device file and POCT1-A parsers", () => {
  it("CSV: header aliases, delimiter detection, decimal comma, quoted fields, grouping by specimen, QC rows", () => {
    const m = parseResultCsv(`﻿Sample ID;Test;Result;Units;Flag;Result Time\r\nSYN-1;GLU;5,4;mmol/L;N;20261203101500\r\nSYN-1;"CR;EA";"0.9";mg/dL;;\r\nSYN-2;GLU;<0.5;mmol/L;L;\r\nQC1;GLU;5.1;mmol/L;;\r\n`);
    assert.equal(m.protocol, "FILE_CSV");
    assert.deepEqual(m.groups.map((g) => [g.specimenId, g.isQc, g.observations.length]), [["SYN-1", false, 2], ["SYN-2", false, 1], ["", true, 1]]);
    assert.equal(m.groups[0]!.observations[0]!.value, 5.4);
    assert.equal(m.groups[0]!.observations[1]!.testCode, "CR;EA");
    assert.equal(m.groups[0]!.observations[0]!.observedAt?.toISOString(), "2026-12-03T10:15:00.000Z");
    assert.equal(m.groups[1]!.observations[0]!.value, 0.5, "a censored value keeps its number; the flag column carries the qualifier");
    const comma = parseResultCsv("specimen_id,test_code,value,unit,qc_level,qc_lot\nQC,GLU,5.0,mmol/L,L1,LOT9\n");
    assert.deepEqual(comma.groups[0]!.qc, { level: "L1", lot: "LOT9" });
  });
  it("CSV refusals: no header, no value column, unterminated quote, too many rows", () => {
    assert.throws(() => parseResultCsv("only one line"), ParseError);
    assert.throws(() => parseResultCsv("sample,test\nSYN,GLU\n"), ParseError);
    assert.throws(() => parseResultCsv('sample,test,value\nSYN,GLU,"5\n'), ParseError);
    assert.throws(() => parseResultCsv("sample,test,value\n" + "SYN,GLU,1\n".repeat(5001)), ParseError);
  });
  it("XML: attributes or child elements; DOCTYPE and ENTITY refused (no external entity is ever resolved)", () => {
    const a = parseResultXml(`<results><result specimen="SYN-1" test="GLU" value="88" unit="mg/dL"/><observation><sample_id>SYN-1</sample_id><code>CREA</code><value>0.9</value><unit>mg/dL</unit></observation></results>`);
    assert.deepEqual(a.groups[0]!.observations.map((o) => [o.testCode, o.value, o.unit]), [["GLU", 88, "mg/dL"], ["CREA", 0.9, "mg/dL"]]);
    assert.throws(() => parseResultXml(`<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><results><result specimen="S" test="T" value="&x;"/></results>`), /DOCTYPE/);
    assert.throws(() => parseResultXml("<results/>"), ParseError);
    assert.equal(parseResultXml(`<results><result specimen="S&amp;1" test="T" value="POS"/></results>`).groups[0]!.observations[0]!.valueText, "POS");
  });
  it("POCT1-A OBS.R01: specimen from SPC.specimen_id, numeric value and unit, QC role, ACK.R01 echoes the control id", () => {
    const raw = `<OBS.R01><HDR><HDR.control_id V="C-1"/></HDR><SVC><SVC.role V="OBS"/><SVC.observation_dttm V="2026-12-03T10:00:00Z"/><SPC.specimen_id V="SYN-7"/><PT><PT.patient_id V="ignored"/></PT><OBS><OBS.observation_id V="GLU"/><OBS.value V="5.4" U="mmol/L"/></OBS><OBS><OBS.observation_id V="HCT"/><OBS.value V="&gt;70" U="%"/></OBS></SVC><SVC><SVC.role V="CTRL"/><OBS><OBS.observation_id V="GLU"/><OBS.value V="5.0" U="mmol/L"/></OBS></SVC></OBS.R01>`;
    const m = parsePoct1a(raw);
    assert.deepEqual(m.groups.map((g) => [g.specimenId, g.isQc]), [["SYN-7", false], ["", true]]);
    assert.deepEqual(m.groups[0]!.observations.map((o) => [o.testCode, o.value, o.unit]), [["GLU", 5.4, "mmol/L"], ["HCT", 70, "%"]]);
    assert.equal(m.messageId, "C-1");
    assert.match(buildPoctAck(raw, true), /<ACK\.type_cd V="AA"\/><ACK\.ack_control_id V="C-1"\/>/);
    assert.match(buildPoctAck(raw, false), /V="AE"/);
    assert.throws(() => parsePoct1a("<HEL.R01/>"), ParseError);
  });
  it("one dispatch for every protocol", () => {
    assert.equal(parseDeviceMessage("FILE_CSV", "test,value,sample\nGLU,1,S\n").protocol, "FILE_CSV");
    assert.equal(parseDeviceMessage("HL7_V2", "MSH|^~\\&|A|B|C|D|1||ORU^R01|1|P|2.5\rOBR|1||S|X\rOBX|1|NM|GLU||1|mg/dL\r").protocol, "HL7_V2");
  });
});
