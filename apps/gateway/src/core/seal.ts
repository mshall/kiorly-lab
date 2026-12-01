import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** AES-256-GCM envelope: [version 1][iv 12][tag 16][ciphertext]. `aad` binds a blob to its slot (file name), so blobs cannot be swapped. */
const VERSION = 1;
export class SealError extends Error {
  constructor(message: string) { super(message); this.name = "SealError"; }
}

export function seal(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  if (key.length !== 32) throw new SealError("key must be 32 bytes");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]);
}

export function open(key: Buffer, blob: Buffer, aad: string): Buffer {
  if (key.length !== 32) throw new SealError("key must be 32 bytes");
  if (blob.length < 29 || blob[0] !== VERSION) throw new SealError("unknown or truncated envelope");
  try {
    const d = createDecipheriv("aes-256-gcm", key, blob.subarray(1, 13), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(blob.subarray(13, 29));
    return Buffer.concat([d.update(blob.subarray(29)), d.final()]);
  } catch {
    throw new SealError("authentication failed (wrong key or tampered data)");
  }
}
