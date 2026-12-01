import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPayments, parseStatementCsv, toMinor } from "./bank-reconcile";

test("CSV: header, quotes, semicolons, bad rows, stable hash", () => {
  const a = parseStatementCsv('date,amount,reference,description\n2026-11-01,1500.50,"TX-1","Smith, J"\n2026-11-02,-20.00,FEE,Bank fee\n');
  assert.deepEqual(a.errors, []); assert.equal(a.lines.length, 2); assert.equal(a.lines[0]!.description, "Smith, J"); assert.equal(a.lines[0]!.amountMinor, 150050); assert.equal(a.lines[1]!.amountMinor, -2000);
  const b = parseStatementCsv("2026-11-01;10;R1;x\r\n"); assert.equal(b.lines.length, 1); assert.equal(b.lines[0]!.reference, "R1");
  const bad = parseStatementCsv("2026-13-45,10,R,x\n2026-11-02,ten,R,x\n2026-11-03,1.234,R,x\n");
  assert.equal(bad.lines.length, 0); assert.equal(bad.errors.length, 3);
  assert.equal(parseStatementCsv("2026-11-01,1,A,x\n").hash, parseStatementCsv("2026-11-01,1,A,x\r\n").hash);
  assert.notEqual(parseStatementCsv("2026-11-01,1,A,x\n").hash, parseStatementCsv("2026-11-01,2,A,x\n").hash);
});
test("money is exact integer minor units", () => { assert.equal(toMinor("0.10"), 10); assert.equal(toMinor("1234.5"), 123450); assert.equal(toMinor("-3.07"), -307); assert.equal(parseStatementCsv("2026-11-01,0.30,R,x").lines[0]!.amountMinor, 30); });
test("matching: exact, reference, amount+date tolerance, ambiguity on either side left to a person", () => {
  const pays = [{ id: "P1", amountMinor: 1000, reference: "R1", date: "2026-11-01" }, { id: "P2", amountMinor: 2000, reference: "R2", date: "2026-11-02" }, { id: "P3", amountMinor: 3000, reference: "", date: "2026-11-03" }, { id: "P4", amountMinor: 500, reference: "", date: "2026-11-04" }, { id: "P5", amountMinor: 500, reference: "", date: "2026-11-04" }, { id: "P6", amountMinor: 900, reference: "", date: "2026-11-04" }];
  const lines = [{ id: "L1", amountMinor: 1000, reference: " r1 ", date: "2026-11-01" }, { id: "L2", amountMinor: 2000, reference: "R2", date: "2026-11-05" }, { id: "L3", amountMinor: 3000, reference: "", date: "2026-11-04" }, { id: "L4", amountMinor: 500, reference: "", date: "2026-11-04" }, { id: "L5", amountMinor: 900, reference: "", date: "2026-11-20" }];
  const r = matchPayments(pays, lines);
  assert.deepEqual(r.matches.map((m) => `${m.paymentId}:${m.lineId}:${m.kind}`), ["P1:L1:EXACT", "P2:L2:REFERENCE", "P3:L3:AMOUNT_DATE"]);
  assert.deepEqual(r.unmatchedPayments.sort(), ["P4", "P5", "P6"]); assert.deepEqual(r.unmatchedLines.sort(), ["L4", "L5"]); // two 500 payments, one line: ambiguous; 900 is 16 days apart
});
