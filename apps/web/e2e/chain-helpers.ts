import { expect, type APIRequestContext } from "@playwright/test";
import { get, post, put, type Lab } from "./lx-helpers";

/** Shared seed for the FHIR / central procurement / branch accounting specs. SYNTHETIC data only, created fresh in the private database. */
export interface Chain { supplierId: string; itemA: string; itemB: string; itemNoSupplier: string; lab2: string; lab2Name: string; bm2: string; bm2Id: string }

/** Second branch, a branch manager restricted to it, one supplier and three items (one without a preferred supplier). The switches stay OFF: the specs turn them on in the browser. */
export async function seedChain(request: APIRequestContext, lab: Lab): Promise<Chain> {
  const owner = lab.tok.owner!;
  const lab2Name = "Branch Two";
  const l2 = await post(request, "/labs", owner, { name: lab2Name, code: "B2" });
  const bm = await post(request, "/staff", owner, { email: `bm2@${lab.slug}.test`, displayName: "BM2 chain", role: "BRANCH_MANAGER", labIds: [l2.id] });
  const bm2 = (await post(request, "/auth/dev-login", null, { orgSlug: lab.slug, email: `bm2@${lab.slug}.test` })).token as string;
  const sup = await post(request, "/inventory/suppliers", owner, { name: "Synthetic Supplier A" });
  const item = (code: string, supplierId?: string) => post(request, "/inventory/items", owner, { code, name: `Item ${code}`, unit: "box", ...(supplierId ? { supplierId } : {}) }).then((x) => x.id as string);
  return { supplierId: sup.id, itemA: await item("CHA1", sup.id), itemB: await item("CHB2", sup.id), itemNoSupplier: await item("CHN3"), lab2: l2.id, lab2Name, bm2, bm2Id: bm.id };
}
export const setSwitch = (request: APIRequestContext, token: string, path: "/fhir-export/settings" | "/chain-management/settings", enabled: boolean) => put(request, path, token, { enabled });
export async function procRequest(request: APIRequestContext, token: string, lines: { itemId: string; qty: number }[], opts: { labId?: string; submit?: boolean } = {}) {
  const r = await post(request, "/procurement/requests", token, { ...(opts.labId ? { labId: opts.labId } : {}), lines });
  if (opts.submit) await post(request, `/procurement/requests/${r.id}/submit`, token, {});
  return r as { id: string; number: string };
}
export { get, expect };
