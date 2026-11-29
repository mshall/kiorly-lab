import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

/**
 * Where the 32-byte local-queue key comes from: the environment (KIORLY_GATEWAY_QUEUE_KEY, base64) or the OS keychain.
 * There is deliberately no plaintext fallback: without a key the agent refuses to start.
 */
export interface KeyProvider { name: string; getKey(): Promise<Buffer> }
export type Exec = (cmd: string, args: string[]) => Promise<string>;

export class KeyUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "KeyUnavailableError"; }
}

export const defaultExec: Exec = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 10_000, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

export function decodeKey(b64: string): Buffer {
  const k = Buffer.from(b64.trim(), "base64");
  if (k.length !== 32) throw new KeyUnavailableError("queue key must be 32 bytes, base64 encoded");
  return k;
}

export function generateKey(): string { return randomBytes(32).toString("base64"); }

export function envKeyProvider(env: Record<string, string | undefined> = process.env): KeyProvider {
  return {
    name: "env",
    async getKey() {
      // KIORLY_GATEWAY_QUEUE_KEY_FILE: a service-manager credential file (systemd LoadCredential, Docker/K8s secret). Preferred over the variable itself.
      const f = env.KIORLY_GATEWAY_QUEUE_KEY_FILE;
      if (f) { try { return decodeKey(await readFile(f, "utf8")); } catch (e) { if (e instanceof KeyUnavailableError) throw e; throw new KeyUnavailableError("cannot read KIORLY_GATEWAY_QUEUE_KEY_FILE"); } }
      const v = env.KIORLY_GATEWAY_QUEUE_KEY;
      if (!v) throw new KeyUnavailableError("KIORLY_GATEWAY_QUEUE_KEY (or _FILE) is not set");
      return decodeKey(v);
    },
  };
}

/** macOS `security` and Linux libsecret `secret-tool`. Windows is not supported here: use the env provider fed by the service manager. */
export function keychainKeyProvider(opts: { platform?: NodeJS.Platform; exec?: Exec; service?: string; account?: string } = {}): KeyProvider {
  const platform = opts.platform ?? process.platform;
  const exec = opts.exec ?? defaultExec;
  const service = opts.service ?? "kiorly-lab-gateway";
  const account = opts.account ?? "queue-key";
  return {
    name: "keychain",
    async getKey() {
      try {
        if (platform === "darwin") return decodeKey(await exec("security", ["find-generic-password", "-s", service, "-a", account, "-w"]));
        if (platform === "linux") return decodeKey(await exec("secret-tool", ["lookup", "service", service, "account", account]));
      } catch (e) {
        if (e instanceof KeyUnavailableError) throw e;
        throw new KeyUnavailableError(`no queue key in the OS keychain (${service}/${account})`);
      }
      throw new KeyUnavailableError(`OS keychain is not supported on ${platform}; use KIORLY_GATEWAY_QUEUE_KEY`);
    },
  };
}

/** Env first, then keychain. */
export function resolveKeyProvider(source: "env" | "keychain" | "auto", env: Record<string, string | undefined> = process.env, exec?: Exec): KeyProvider {
  if (source === "env") return envKeyProvider(env);
  const kc = keychainKeyProvider({ exec });
  if (source === "keychain") return kc;
  return { name: "auto", async getKey() { return env.KIORLY_GATEWAY_QUEUE_KEY || env.KIORLY_GATEWAY_QUEUE_KEY_FILE ? envKeyProvider(env).getKey() : kc.getKey(); } };
}
