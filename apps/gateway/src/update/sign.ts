import { createHash, createPrivateKey, sign } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { canonicalJson, type ReleaseManifest, type SignedManifest } from "./manifest.ts";

/** Release-side tooling. The private key lives on the release machine only (HSM or offline), never in the repository, never on a lab PC. */
async function walk(dir: string, root = dir): Promise<string[]> {
  const out: string[] = [];
  for (const e of (await readdir(dir)).sort()) {
    const p = join(dir, e);
    if ((await stat(p)).isDirectory()) out.push(...(await walk(p, root)));
    else if (e !== "release.json") out.push(relative(root, p).split("\\").join("/"));
  }
  return out;
}

export async function buildManifest(dir: string, version: string, channel: "stable" | "pilot", opts: { minimumCurrentVersion?: string; now?: Date } = {}): Promise<ReleaseManifest> {
  const files = [];
  for (const path of await walk(dir)) {
    const b = await readFile(join(dir, path));
    files.push({ path, sha256: createHash("sha256").update(b).digest("hex"), bytes: b.length });
  }
  return { schema: 1, product: "kiorly-lab-gateway", version, channel, issuedAt: (opts.now ?? new Date()).toISOString(), minimumCurrentVersion: opts.minimumCurrentVersion, files };
}

export function signManifest(m: ReleaseManifest, privateKeyPem: string, keyId: string): SignedManifest {
  return { manifest: m, keyId, signature: sign(null, Buffer.from(canonicalJson(m)), createPrivateKey(privateKeyPem)).toString("base64") };
}
