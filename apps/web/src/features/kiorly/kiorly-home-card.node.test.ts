import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Founder decision, 28 Nov 2026: the Kiorly home card is a pending action and cannot be hidden. */
describe("Kiorly home card", () => {
  const src = readFileSync(join(import.meta.dirname, "KiorlyFrontDoor.tsx"), "utf8");
  it("has no dismiss control and no stored dismissal", () => {
    assert.doesNotMatch(src, /home-card-dismiss|home-card-show|dismissed-cards|useDismissedHomeCard|setCardDismissed/);
  });
  it("is still gated on the connection state", () => {
    assert.match(src, /\["NOT_CONNECTED", "IN_PROGRESS"\]\.includes/);
  });
});
