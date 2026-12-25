import { encodeQr } from "@kiorly/barcode/qr";

/**
 * QR for 2D specimen labels (accession + barcode + order): byte mode, error-correction level M, versions 1-6 (up to 106 bytes) -> boolean matrix / SVG.
 * The symbol comes from `@kiorly/barcode` (`compat: "lab-specimens"`, the mask rule of the former in-repo encoder), pinned byte for byte by `qr-golden`.
 * This module keeps its own size limit and SVG writer. The GF(256) Reed-Solomon helper below is the only part of the former encoder that stays,
 * because it is exported and covered by the ISO 18004 vector test.
 */
export const QR_MAX_BYTES = 106;

const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!; })();
const gmul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function rsGenerator(n: number): number[] {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    g.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= gmul(c, EXP[i]!); });
    g = next;
  }
  return g;
}
export function rsEncode(data: number[], ecLen: number): number[] {
  const gen = rsGenerator(ecLen);
  const res = new Array<number>(ecLen).fill(0);
  for (const d of data) {
    const factor = d ^ res[0]!;
    res.shift();
    res.push(0);
    for (let i = 0; i < ecLen; i++) res[i]! ^= gmul(gen[i + 1]!, factor);
  }
  return res;
}

/** Encodes UTF-8 text; returns the module matrix (true = dark). Throws when the payload exceeds QR_MAX_BYTES. */
export function qrMatrix(text: string): boolean[][] {
  const length = Buffer.byteLength(text, "utf8");
  if (length > QR_MAX_BYTES) throw new RangeError(`QR payload too long (${length} > ${QR_MAX_BYTES} bytes)`);
  return encodeQr(text, { ecc: "M", compat: "lab-specimens" }).modules.map((row) => [...row]);
}

/** Scalable SVG (quiet zone 4 modules). */
export function qrSvg(text: string, px = 4): string {
  const g = qrMatrix(text);
  const n = g.length + 8;
  const rects: string[] = [];
  g.forEach((row, r) => { let c = 0; while (c < row.length) { if (!row[c]) { c++; continue; } let e = c; while (e < row.length && row[e]) e++; rects.push(`<rect x="${c + 4}" y="${r + 4}" width="${e - c}" height="1"/>`); c = e; } });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * px}" height="${n * px}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><g fill="#000">${rects.join("")}</g></svg>`;
}
