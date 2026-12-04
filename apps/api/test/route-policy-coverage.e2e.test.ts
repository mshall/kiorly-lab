import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { DiscoveryService, MetadataScanner, Reflector, ModulesContainer } from "@nestjs/core";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { routePolicy } from "@kiorex/engines/testkit";
import { IS_PUBLIC, PERMS } from "../src/auth/decorators";
import { bootApp, type TestApp } from "./helpers/app";

/** E02 default-deny at the route level (shared kit: routePolicy). Handlers that need only a signed-in user must be on the reviewed list, so a new route can never silently become "any logged-in user may call it". */
const AUTH_ONLY = new Set<string>([
  // PINNED snapshot (1 Dec 2026) of handlers that need only a signed-in user (self-service, mobile device/inbox, setup wizard, growth links, lab switcher).
  // Pinning is the control: a NEW route cannot join this list by accident. Service-level checks inside them were not re-audited by this test.
  "AdminController.labs",
  "AdminController.me",
  "AuthController.changePassword",
  "GrowthMobileController.commissionRate",
  "GrowthMobileController.commissionStatement",
  // OB-27: a staff member reads only their own credentials and what they may do today (never another person's); the register itself is staff.manage
  "CredentialsController.mine",
  "GrowthMobileController.create",
  "GrowthMobileController.links",
  "GrowthMobileController.overview",
  "GrowthMobileController.qr",
  "GrowthMobileController.update",
  "MePreferencesController.get",
  "MePreferencesController.put",
  "MobileAlertsController.ack",
  "MobileAlertsController.list",
  "MobileController.bootstrap",
  "MobileController.devices",
  "MobileController.inbox",
  "MobileController.pushTest",
  "MobileController.pushToken",
  "MobileController.read",
  "MobileController.readAll",
  "MobileController.register",
  "MobileController.revoke",
  "MobileController.search",
  "MobileController.summary",
  "MobileController.upgradeRequest",
  "ProviderLinksController.access",
  "ProviderLinksController.commissionRate",
  "ProviderLinksController.commissionStatement",
  "ProviderLinksController.commissionStatementCsv",
  "ProviderLinksController.commissionStatementPrint",
  "ProviderLinksController.create",
  "ProviderLinksController.list",
  "ProviderLinksController.performance",
  "ProviderLinksController.poster",
  "ProviderLinksController.qrPng",
  "ProviderLinksController.qrSvg",
  "ProviderLinksController.recommendations",
  "ProviderLinksController.summary",
  "ProviderLinksController.update",
  "SetupController.dismiss",
  "SetupController.get",
  "SetupController.step",
]);

describe("E02 route policy coverage (default deny)", () => {
  let t: TestApp;
  before(async () => { t = await bootApp(); });
  after(async () => { await t.close(); });

  it("every route is @Public, @Perm-protected or on the reviewed signed-in-only list", () => {
    const routes = routePolicy.collectNestRoutes({ DiscoveryService, MetadataScanner, Reflector, ModulesContainer, METHOD_METADATA, PATH_METADATA } as never, t.app, { IS_PUBLIC, REQUIRES_PERM: PERMS });
    const r = routePolicy.auditRoutePolicies(routes, AUTH_ONLY);
    console.log(`E02 routes=${r.total} public=${r.publicRoutes} perm=${r.permRoutes} signed-in-only=${r.signedInOnly.length}`);
    assert.ok(r.total > 300);
    assert.deepEqual(r.unreviewed, [], `routes with neither @Public nor @Perm (add @Perm, or review and list them):\n${r.unreviewed.join("\n")}`);
    assert.deepEqual(r.staleReviewed, [], "entries on the reviewed list that no longer exist");
  });
});
