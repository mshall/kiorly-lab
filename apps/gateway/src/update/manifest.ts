import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join, normalize, sep } from "node:path";

export interface ReleaseFile { path: string; sha256: string; bytes: number }
export interface ReleaseManifest {
  schema: 1;
  product: "kiorly-lab-gateway";
  version: string;
  channel: "stable" | "pilot";
  issuedAt: string;
  /** Oldest installed version allowed to jump straight to this one. */
  minimumCurrentVersion?: string;
  files: ReleaseFile[];
}
export interface SignedManifest { manifest: ReleaseManifest; keyId: string; signature: string }

export type UpdateRejection = "BAD_ENVELOPE" | "UNKNOWN_KEY" | "KEY_REVOKED" | "BAD_SIGNATURE" | "WRONG_PRODUCT" | "NOT_NEWER" | "CURRENT_TOO_OLD" | "FUTURE_DATED" | "FILE_MISSING" | "FILE_HASH_MISMATCH" | "UNSAFE_PATH";
export class UpdateRejected extends Error {
  readonly code: UpdateRejection;
  constructor(code: UpdateRejection, message?: string) { super(message ?? code); this.name = "UpdateRejected"; this.code = code; }
}

/** Deterministic JSON: object keys sorted, no whitespace. This is the exact byte string that is signed. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

const semver = (v: string): [number, number, number] => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new UpdateRejected("BAD_ENVELOPE", `bad version ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
};
export const compareVersions = (a: string, b: string): number => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };

export interface TrustOptions {
  /** keyId -> Ed25519 public key (PEM, SPKI). Pinned in the install, not downloaded. */
  trustedKeys: Record<string, string>;
  revokedKeyIds?: string[];
  currentVersion: string;
  now?: () => number;
}

/** Verifies signature, product, freshness and no-downgrade. Throws `UpdateRejected`; returns the manifest only when everything holds. Executes nothing. */
export function verifySignedManifest(env: unknown, t: TrustOptions): ReleaseManifest {
  const e = env as Partial<SignedManifest>;
  if (!e || typeof e !== "object" || !e.manifest || typeof e.keyId !== "string" || typeof e.signature !== "string") throw new UpdateRejected("BAD_ENVELOPE");
  if (t.revokedKeyIds?.includes(e.keyId)) throw new UpdateRejected("KEY_REVOKED");
  const pem = t.trustedKeys[e.keyId];
  if (!pem) throw new UpdateRejected("UNKNOWN_KEY");
  let ok = false;
  try { ok = verify(null, Buffer.from(canonicalJson(e.manifest)), createPublicKey(pem), Buffer.from(e.signature, "base64")); } catch { ok = false; }
  if (!ok) throw new UpdateRejected("BAD_SIGNATURE");
  const m = e.manifest;
  if (m.schema !== 1 || m.product !== "kiorly-lab-gateway" || !Array.isArray(m.files)) throw new UpdateRejected("WRONG_PRODUCT");
  if (Date.parse(m.issuedAt) > (t.now?.() ?? Date.now()) + 24 * 3_600_000) throw new UpdateRejected("FUTURE_DATED");
  if (compareVersions(m.version, t.currentVersion) <= 0) throw new UpdateRejected("NOT_NEWER");
  if (m.minimumCurrentVersion && compareVersions(t.currentVersion, m.minimumCurrentVersion) < 0) throw new UpdateRejected("CURRENT_TOO_OLD");
  return m;
}

/** Verifies every listed file in `dir` against the signed hashes. Refuses absolute paths and `..`. */
export async function verifyFiles(dir: string, m: ReleaseManifest): Promise<void> {
  for (const f of m.files) {
    const n = normalize(f.path);
    if (n.startsWith("..") || n.startsWith(sep) || /^[A-Za-z]:/.test(n) || n.includes(`..${sep}`)) throw new UpdateRejected("UNSAFE_PATH", f.path);
    const p = join(dir, n);
    const st = await stat(p).catch(() => undefined);
    if (!st?.isFile()) throw new UpdateRejected("FILE_MISSING", f.path);
    if (st.size !== f.bytes || createHash("sha256").update(await readFile(p)).digest("hex") !== f.sha256) throw new UpdateRejected("FILE_HASH_MISMATCH", f.path);
  }
}

/** The only entry the updater uses: signature first, files second. Staging and switching the installed version is an operator step. */
export async function checkRelease(dir: string, envelope: unknown, t: TrustOptions): Promise<ReleaseManifest> {
  const m = verifySignedManifest(envelope, t);
  await verifyFiles(dir, m);
  return m;
}
