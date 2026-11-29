import type { CloudClient } from "./client.ts";
import type { CredentialStore } from "./credentials.ts";

/** Exchanges a one-time enrolment code for the per-gateway credential and stores it encrypted. The code is never stored or logged. */
export async function enrol(client: CloudClient, store: CredentialStore, code: string): Promise<{ gatewayId: string; instruments: number }> {
  const trimmed = code.trim();
  if (trimmed.length < 8) throw new Error("enrolment code looks too short");
  const r = await client.enrol(trimmed);
  await store.set(r.gatewayId, r.key, new Date().toISOString());
  return { gatewayId: r.gatewayId, instruments: r.instruments?.length ?? 0 };
}
