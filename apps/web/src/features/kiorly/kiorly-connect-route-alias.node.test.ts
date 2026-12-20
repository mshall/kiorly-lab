import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

describe("connect routes (lab)", () => {
  it("mounts /kiorly-connect and /kiorly-connect/steps", () => {
    const app = readFileSync(join(here, "../../app/App.tsx"), "utf8");
    assert.match(app, /path="kiorly-connect"/);
    assert.match(app, /path="kiorly-connect\/steps"/);
  });
  it("UI links and the API wire use /kiorly-connect", () => {
    const door = readFileSync(join(here, "KiorlyFrontDoor.tsx"), "utf8");
    assert.match(door, /const PAGE = "\/kiorly-connect"/);
    assert.match(door, /const API = "\/kiorly-connect"/);
    assert.doesNotMatch(door, /api(?:<[^>]+>)?\(`\$\{PAGE\}/);
    const wizard = readFileSync(join(here, "KiorlyConnectPage.tsx"), "utf8");
    assert.match(wizard, /api<Connect>\("\/kiorly-connect"\)/);
    const shell = readFileSync(join(here, "../../components/AppShell.tsx"), "utf8");
    assert.match(shell, /to: "\/kiorly-connect"/);
    const growth = readFileSync(join(here, "../growth/GrowthPage.tsx"), "utf8");
    assert.match(growth, /to="\/kiorly-connect"/);
  });
});
