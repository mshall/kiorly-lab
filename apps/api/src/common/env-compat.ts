/**
 * Dual-read for renamed environment keys (founder rule 12 Dec 2026: Kiorly becomes Kiorly).
 * `kiorlyEnv(env, "MODE")` reads KIORLY_MODE first and falls back to the legacy key for deployments that still write it.
 * Deployment manifests write only the KIORLY_ key; the fallback is removed once every environment has been redeployed.
 */
const LEGACY_PREFIX = "KIOREX_";

export function kiorlyEnv(env: Record<string, string | undefined>, name: string): string | undefined {
  return env[`KIORLY_${name}`] ?? env[`${LEGACY_PREFIX}${name}`];
}

/** Legacy spelling of a KIORLY_ key, for code that lists the names it accepts. */
export const legacyEnvKey = (name: string): string => `${LEGACY_PREFIX}${name}`;
