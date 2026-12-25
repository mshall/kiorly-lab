import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { qrSvg } from "../qr-svg";
import { goldenPayloads, sha256 } from "./payloads.test";

/**
 * W392 golden symbol test. `golden.json` holds SHA-256 hashes generated from the OLD encoder (`qrcode` 1.5.x `toString(..., svg, M, margin 4)`)
 * BEFORE the swap to `@kiorly/barcode`. The test proves `qrSvg` still produces those exact bytes. Synthetic payload shapes only.
 */
const golden = JSON.parse(readFileSync(join(__dirname, "golden.json"), "utf8")) as { svg: string[]; svgColors: string };
const payloads = goldenPayloads();

describe("QR golden symbols (W392)", () => {
  it("corpus size is pinned", () => {
    assert.equal(payloads.length, golden.svg.length);
    assert.ok(payloads.length >= 100);
  });
  it("qrSvg bytes equal the pre-swap library output for every payload", async () => {
    for (let i = 0; i < payloads.length; i += 1) assert.equal(sha256(await qrSvg(payloads[i]!)), golden.svg[i], `svg #${i} ${payloads[i]}`);
  });
  it("qrSvg with custom colours equals the pre-swap output", async () => {
    const h = sha256((await Promise.all(payloads.slice(0, 20).map((p) => qrSvg(p, { color: "#1e1b4b", background: "#f8fafc" })))).join("\n"));
    assert.equal(h, golden.svgColors);
  });
});
