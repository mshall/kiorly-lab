import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QR_MAX_BYTES, qrMatrix, qrSvg } from "../qr";
import { sha256, specimenPayloads } from "./payloads.test";

/**
 * W392 golden symbol test. `golden.json` holds SHA-256 hashes of the module matrix and the SVG produced by the OLD in-repo encoder, generated BEFORE
 * the swap to `@kiorly/barcode` (`compat: "lab-specimens"`). After the swap the product code must give the same bytes.
 */
const golden = JSON.parse(readFileSync(join(__dirname, "golden.json"), "utf8")) as { matrix: string[]; svg: string[] };
const payloads = specimenPayloads();
const matrixText = (g: boolean[][]) => g.map((r) => r.map((v) => (v ? "1" : "0")).join("")).join("\n");

describe("specimen QR golden symbols (W392)", () => {
  it("corpus size is pinned", () => {
    assert.equal(payloads.length, golden.matrix.length);
    assert.equal(payloads.length, golden.svg.length);
    assert.ok(payloads.length >= 200);
  });
  it("qrMatrix equals the pre-swap encoder for every payload", () => {
    for (let i = 0; i < payloads.length; i += 1) assert.equal(sha256(matrixText(qrMatrix(payloads[i]!))), golden.matrix[i], `matrix #${i} len ${Buffer.byteLength(payloads[i]!)}`);
  });
  it("qrSvg equals the pre-swap SVG for every payload", () => {
    for (let i = 0; i < payloads.length; i += 1) assert.equal(sha256(qrSvg(payloads[i]!)), golden.svg[i], `svg #${i}`);
  });
  it("the product size limit stays", () => {
    assert.equal(QR_MAX_BYTES, 106);
    assert.throws(() => qrMatrix("x".repeat(QR_MAX_BYTES + 1)), RangeError);
  });
});
