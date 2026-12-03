import type { WorklistEntry } from "../cloud/client.ts";

/**
 * Host query (orders down to the analyzer by specimen barcode), answered ONLY from the gateway's encrypted local worklist cache, so the bench keeps working while
 * the cloud is unreachable (as long as the cache is fresh). The answer carries test codes, priority and the opaque patient reference; never a name, date of
 * birth or phone. A query is not a result: it is never queued or uploaded.
 */
export type HostQueryFn = (specimenBarcode: string) => Promise<WorklistEntry | undefined>;

const hl7Ts = (d = new Date()) => d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
const clean = (s: string) => s.replace(/[|^~\\&\r\n]/g, "");

// ------------------------------------------------------------------ ASTM E1394

/** True when the message is a host query (a Q record and no result record). */
export const isAstmQuery = (msg: string): boolean => /(^|\r)Q\|/.test(msg) && !/(^|\r)R\|/.test(msg);

/** Specimen ids asked for: Q field 3 (starting range id) is `patient^specimen` or `^specimen`; repeats separated by `\`. */
export function astmQueryBarcodes(msg: string): string[] {
  const out: string[] = [];
  for (const rec of msg.split(/\r|\n/)) {
    if (!rec.startsWith("Q|")) continue;
    for (const rep of (rec.split("|")[2] ?? "").split("\\")) {
      const c = rep.split("^");
      const id = (c[1] || c[0] || "").trim();
      if (id && id.toUpperCase() !== "ALL") out.push(id);
    }
  }
  return out;
}

/** The records the host sends back: H, then per known specimen P and O; L|1|N, or L|1|I ("no information") when nothing was found. */
export function astmQueryAnswer(found: WorklistEntry[]): string[] {
  const recs = ["H|\\^&|||KIORLY-GATEWAY|||||||P|1"];
  found.forEach((e, i) => {
    recs.push(`P|${i + 1}||${clean(e.patientRef)}`);
    recs.push(`O|1|${clean(e.specimenBarcode)}||${e.tests.map((t) => `^^^${clean(t)}`).join("\\")}|${e.priority === "STAT" ? "S" : "R"}||||||N`);
  });
  recs.push(`L|1|${found.length ? "N" : "I"}`);
  return recs;
}

// ------------------------------------------------------------------ HL7 v2.5.1

const fields = (seg: string) => seg.split("|");
const segOf = (msg: string, id: string) => msg.split("\r").find((s) => s.startsWith(`${id}|`));

/** QBP^Q11 (v2.5 order query) or the legacy QRY^Q02: the specimen barcode is QPD-3 (QBP) or QRD-8 (QRY). */
export function hl7QueryBarcode(msg: string): { kind: "QBP" | "QRY"; barcode: string; control: string; queryTag: string } | undefined {
  const msh = segOf(msg, "MSH");
  if (!msh) return undefined;
  const f = fields(msh);
  const type = (f[8] ?? "").split("^")[0];
  if (type === "QBP") {
    const q = fields(segOf(msg, "QPD") ?? "");
    const bc = (q[3] ?? "").split("^")[0]?.trim();
    return bc ? { kind: "QBP", barcode: bc, control: f[9] ?? "", queryTag: q[2] ?? "" } : undefined;
  }
  if (type === "QRY") {
    const q = fields(segOf(msg, "QRD") ?? "");
    const bc = (q[8] ?? "").split("^")[0]?.trim();
    return bc ? { kind: "QRY", barcode: bc, control: f[9] ?? "", queryTag: q[4] ?? "" } : undefined;
  }
  return undefined;
}

/** RSP^K11 answering a QBP^Q11: MSA, QAK (OK or NF), the query echoed, then ORC/OBR per test of the specimen. */
export function hl7QueryResponse(query: string, q: { control: string; queryTag: string; barcode: string }, e: WorklistEntry | undefined): string {
  const msh = fields(segOf(query, "MSH") ?? "MSH|^~\\&");
  const segs = [
    `MSH|^~\\&|KIORLY-GATEWAY|LAB|${msh[2] ?? ""}|${msh[3] ?? ""}|${hl7Ts()}||RSP^K11^RSP_K11|R${clean(q.control)}|P|2.5.1`,
    `MSA|AA|${clean(q.control)}`,
    `QAK|${clean(q.queryTag)}|${e ? "OK" : "NF"}`,
    segOf(query, "QPD") ?? `QPD|||${clean(q.barcode)}`,
  ];
  if (e) {
    segs.push(`PID|1||${clean(e.patientRef)}`);
    e.tests.forEach((t, i) => { segs.push(`ORC|NW|${clean(e.specimenBarcode)}`); segs.push(`OBR|${i + 1}|${clean(e.specimenBarcode)}||${clean(t)}|${e.priority === "STAT" ? "S" : "R"}`); });
  }
  return segs.join("\r") + "\r";
}

/** OML^O21 (laboratory order) pushed to an analyzer that accepts unsolicited orders: one ORC/OBR per test and an SPM for the specimen. */
export function buildOmlO21(e: WorklistEntry, control: string, receiver = "ANALYZER"): string {
  const segs = [`MSH|^~\\&|KIORLY-GATEWAY|LAB|${clean(receiver)}|LAB|${hl7Ts()}||OML^O21^OML_O21|${clean(control)}|P|2.5.1`, `PID|1||${clean(e.patientRef)}`];
  e.tests.forEach((t, i) => { segs.push(`ORC|NW|${clean(e.specimenBarcode)}||||||||||||||||||||`); segs.push(`OBR|${i + 1}|${clean(e.specimenBarcode)}||${clean(t)}|${e.priority === "STAT" ? "S" : "R"}`); });
  segs.push(`SPM|1|${clean(e.specimenBarcode)}`);
  return segs.join("\r") + "\r";
}
