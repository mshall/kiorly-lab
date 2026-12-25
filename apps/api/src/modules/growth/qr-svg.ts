import QRCode from "qrcode";
import { qrSvg as encodeQrSvg } from "@kiorly/barcode/qr";

/**
 * Server-side QR codes (ARCH 4.2): local encoder, error correction M, 4-module quiet zone, no third-party QR service.
 * The payload is always the link URL only (no patient data, nothing variable but the code).
 * SVG comes from `@kiorly/barcode` with `compat: "qrcode"` (byte-identical to the `qrcode` library output this module used before, pinned by
 * `qr-golden`); PNG keeps `qrcode` because the shared package has no raster output.
 */
const BASE = { errorCorrectionLevel: "M" as const, margin: 4 };

export async function qrSvg(url: string, opts?: { color?: string; background?: string }): Promise<string> {
  return encodeQrSvg(url, { ecc: "M", compat: "qrcode", margin: 4, color: opts?.color ?? "#000000", background: opts?.background ?? "#ffffff" });
}

export async function qrPng(url: string, width = 768): Promise<Buffer> {
  const w = Math.min(2048, Math.max(128, Math.round(width)));
  return QRCode.toBuffer(url, { ...BASE, type: "png", width: w, color: { dark: "#000000", light: "#ffffff" } });
}
