import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { policy } from "@kiorly/engines";
import { PERMISSIONS, PRIVILEGED_ROLES, ROLE_PERMISSIONS, SIGNATORY_ROLES, hasPermission } from "./rbac";
import type { StaffRole } from "../generated/prisma/client";

/**
 * E02 parity: the live RBAC (rbac.ts) is NOT replaced. The comparison itself is the shared @kiorly/engines policy.parityMismatches (every role x
 * permission, default deny, cross-tenant denial); this file only adapts Lab's role table and pins Lab's own separation-of-duty rules.
 */
const ROLES = Object.keys(ROLE_PERMISSIONS) as StaffRole[];
const table = Object.fromEntries(ROLES.map((r) => [r, new Set<string>(ROLE_PERMISSIONS[r])])) as Record<string, ReadonlySet<string>>;

describe("E02 live Lab RBAC == @kiorly/engines policy decisions", () => {
  it("shared parity check finds no mismatch between the live table and the engine", () => {
    assert.deepEqual(policy.parityMismatches(table, PERMISSIONS), []);
    assert.ok(ROLES.length * PERMISSIONS.length > 400);
  });
  it("every role only holds catalogue permissions (no dangling names) and no role has duplicates", () => {
    const known = new Set<string>(PERMISSIONS);
    for (const r of ROLES) { assert.equal(new Set(ROLE_PERMISSIONS[r]).size, ROLE_PERMISSIONS[r].length, `${r} duplicates`); for (const p of ROLE_PERMISSIONS[r]) assert.ok(known.has(p), `${r} ${p}`); }
  });
  it("OWNER and LAB_DIRECTOR hold every permission; nobody else does", () => {
    for (const r of ["OWNER", "LAB_DIRECTOR"] as StaffRole[]) assert.deepEqual([...ROLE_PERMISSIONS[r]].sort(), [...PERMISSIONS].sort());
    for (const r of ROLES.filter((x) => x !== "OWNER" && x !== "LAB_DIRECTOR")) assert.ok(ROLE_PERMISSIONS[r].length < PERMISSIONS.length, r);
  });
  it("separation of duties: preparer never approves, signatory never touches money, bench never signs", () => {
    // reconciliation: preparing (finance) and closing (branch manager) are different roles
    assert.equal(hasPermission("FINANCE", "finance.reconcile"), true);
    assert.equal(hasPermission("FINANCE", "finance.reconcile.approve"), false);
    assert.equal(hasPermission("BRANCH_MANAGER", "finance.reconcile"), false);
    // reports are signed and medically validated only by signatories (and the owner/director)
    for (const r of ROLES) {
      const signs = hasPermission(r, "reports.sign"), validates = hasPermission(r, "results.medical_validate");
      assert.equal(signs, ["OWNER", "LAB_DIRECTOR", "AUTHORIZED_SIGNATORY"].includes(r), `sign ${r}`);
      assert.equal(validates, signs, `validate ${r}`);
    }
    for (const r of ["PHLEBOTOMIST", "RECEPTION", "FINANCE", "TECHNOLOGIST", "SUPERVISOR", "BRANCH_MANAGER"] as StaffRole[]) assert.equal(hasPermission(r, "reports.sign"), false, r);
    assert.equal(hasPermission("AUTHORIZED_SIGNATORY", "billing.payment"), false);
    // a technologist who enters a result cannot medically validate it
    assert.equal(hasPermission("TECHNOLOGIST", "results.enter"), true);
    assert.equal(hasPermission("TECHNOLOGIST", "results.medical_validate"), false);
    // destructive ops stay with owner/director
    for (const p of ["catalogue.reset", "ops.inbox.replay", "settings.manage", "audit.verify", "providers.manage"] as const) for (const r of ROLES.filter((x) => x !== "OWNER" && x !== "LAB_DIRECTOR")) assert.equal(hasPermission(r, p), false, `${r} ${p}`);
  });
  it("privileged and signatory role lists are subsets of the role table", () => {
    for (const r of [...PRIVILEGED_ROLES, ...SIGNATORY_ROLES]) assert.ok(ROLES.includes(r), r);
  });
});
