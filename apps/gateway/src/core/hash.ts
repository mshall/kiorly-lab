import { createHash } from "node:crypto";

export const sha256Hex = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");
export const messageHash = (instrumentId: string, payload: string): string => sha256Hex(`${instrumentId}\0${payload}`);
/** Server accepts 8..120 chars. Stable per buffered message: a replay after a crash sends the same key. */
export const idempotencyKey = (hash: string): string => `kx1:${hash}`;
