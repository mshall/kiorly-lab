/**
 * W241: `@kiorly/flag-snapshot` is consumed as a committed tarball under vendor/ (like every other shared piece of this repository): a `file:` dependency, lockfile integrity,
 * the installed copy is the pinned one, and no second copy of the consumer lives in src/. Pin: kiorly-backend-components 3be92863 (0.3.1) or later, never 06ea519c.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const apiRoot = join(__dirname, "..", "..");
const repoRoot = join(apiRoot, "..", "..");
const spec = (JSON.parse(readFileSync(join(apiRoot, "package.json"), "utf8")).dependencies as Record<string, string>)["@kiorly/flag-snapshot"] ?? "";
const pinned = /^file:\.\.\/\.\.\/vendor\/kiorly-flag-snapshot-(\d+\.\d+\.\d+)\.tgz$/.exec(spec)?.[1];
const atLeast = (v: string, min: string) => { const a = v.split(".").map(Number), b = min.split(".").map(Number); return a[0]! > b[0]! || (a[0] === b[0] && (a[1]! > b[1]! || (a[1] === b[1] && a[2]! >= b[2]!))); };

describe("@kiorly/flag-snapshot pin (W241)", () => {
  it("is a vendored tarball dependency at 0.3.1 or later, and it is the installed one", () => {
    assert.ok(pinned, `apps/api pins a vendored tarball, got ${spec}`);
    assert.ok(atLeast(pinned, "0.3.1"), `${pinned} must be 0.3.1 or later (0.3.1 is the first with the fixed pack tool)`);
    assert.deepEqual(readdirSync(join(repoRoot, "vendor")).filter((f) => f.startsWith("kiorly-flag-snapshot-")), [`kiorly-flag-snapshot-${pinned}.tgz`], "exactly the pinned tarball, no stale version");
    const installed = JSON.parse(readFileSync(require.resolve("@kiorly/flag-snapshot/package.json"), "utf8")) as { version: string; peerDependencies: Record<string, string>; dependencies?: unknown };
    assert.equal(installed.version, pinned);
    assert.deepEqual(installed.peerDependencies, { "@kiorly/contracts": "*" });
    assert.equal(installed.dependencies, undefined, "the slim pack has no runtime dependencies (no Nest, no Prisma)");
  });

  it("the lockfile records the tarball path and the integrity hash of the committed bytes", () => {
    const lock = JSON.parse(readFileSync(join(repoRoot, "package-lock.json"), "utf8")) as { packages: Record<string, { version?: string; resolved?: string; integrity?: string }> };
    const entry = lock.packages["node_modules/@kiorly/flag-snapshot"];
    assert.ok(entry, "lockfile entry");
    assert.equal(entry.resolved, `file:vendor/kiorly-flag-snapshot-${pinned}.tgz`);
    assert.equal(entry.version, pinned);
    const sha512 = `sha512-${createHash("sha512").update(readFileSync(join(repoRoot, "vendor", `kiorly-flag-snapshot-${pinned}.tgz`))).digest("base64")}`;
    assert.equal(entry.integrity, sha512, "the committed tarball is the one the lockfile pins");
  });

  it("no copy of the snapshot consumer remains in the Lab feature-flags source (no local signing or verification of snapshots)", () => {
    const dir = join(apiRoot, "src", "feature-flags");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
      const text = readFileSync(join(dir, f), "utf8");
      assert.doesNotMatch(text, /\b(verifySnapshot|signSnapshot|signControlPlaneRequest|signControlRequest)\b/, `${f} must not sign or verify snapshots itself`);
    }
  });
});
