import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PrismaClient } from "../generated/prisma/client";
import { dryRunMapping } from "@kiorex/contracts";
import { labIdentityRecords } from "./adapter";

// Synthetic rows. The fake has only findMany, so any write would throw.
const rows = {
  tenant: [{ id: "t1", name: "Synthetic Lab", marketCode: "EG" }],
  lab: [{ id: "l1", name: "Main", licenceNo: "own" }, { id: "l2", name: "Second", licenceNo: null }],
  facilityVerification: [{ labId: "l1", licenceAuthority: "MOH", licenceNo: "V-1", licenceExpiresAt: null }],
  staffCredential: [],
  staffUser: [{ id: "s1", displayName: "A", role: "LAB_DIRECTOR", subject: "sub1", signatoryLicenceNo: "S-1", signatoryLicenceExpiresAt: new Date("2028-01-02T00:00:00Z") }],
};
const prisma = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, { findMany: async () => v }])) as unknown as PrismaClient;

describe("laboratory identity adoption", () => {
  it("prefers the reviewed licence authority and keeps licence expiry", async () => {
    const r = await labIdentityRecords(prisma, "kx");
    assert.deepEqual(r.map((x) => [x.kind, x.localId, x.licences.length]), [["ORGANIZATION", "t1", 0], ["FACILITY", "l1", 1], ["FACILITY", "l2", 0], ["PRACTITIONER", "s1", 1]]);
    assert.deepEqual(r[1]!.licences[0], { authority: "MOH", number: "V-1" });
    assert.deepEqual(r[3]!.licences[0], { authority: "EG_LABORATORY_SYNDICATE", number: "S-1", validTo: "2028-01-02" });
  });

  it("stands alone with no registry", async () => {
    const report = await dryRunMapping(await labIdentityRecords(prisma));
    assert.ok(report.proposals.every((p) => p.state === "UNMAPPED"));
  });
});
