import { PlanCatalog } from "@kiorly/commerce-kernel";
import type { Edition } from "../generated/prisma/client";
import type { Capability } from "./ports";

/**
 * Lab edition matrix (PRD KX-07 section 02) on the commerce kernel's PlanCatalog. Ranks: LITE 0, PRO 1, CHAIN 2. Limits (users, labs) are NOT decided for
 * the Lab (NEEDS_HUMAN LG-SUB-6), so they are null (nothing enforced or promised). Prices are PlanPrice rows (NH-LB-004), never here.
 */
export const LAB_PLAN_CATALOG = new PlanCatalog<Capability>([
  { edition: "LITE", rank: 0, maxUsers: null, maxBranches: null, capabilities: ["kiorex_bookings"], addOns: [] },
  { edition: "PRO", rank: 1, maxUsers: null, maxBranches: null, capabilities: ["kiorex_bookings", "analyzer_interfaces", "home_collection", "referral_labs"], addOns: [] },
  { edition: "CHAIN", rank: 2, maxUsers: null, maxBranches: null, capabilities: ["kiorex_bookings", "analyzer_interfaces", "home_collection", "referral_labs", "multi_branch"], addOns: [] },
]);

/** Capabilities per edition, read from the catalogue (admin screens, branch limit). */
export const EDITION_CAPABILITIES: Record<Edition, readonly Capability[]> = Object.fromEntries(LAB_PLAN_CATALOG.plans.map((p) => [p.edition, p.capabilities])) as Record<Edition, readonly Capability[]>;
