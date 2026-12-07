import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MARKETPLACE_ACQUISITION_FLAG,
  MarketplaceAcquisitionEvaluateService,
} from "./marketplace-acquisition-evaluate.service";

describe("Lab marketplace acquisition evaluate-only adapter (ADR-110)", () => {
  it("flag key is lab.marketplace_acquisition", () => {
    assert.equal(MARKETPLACE_ACQUISITION_FLAG, "lab.marketplace_acquisition");
  });

  it("evaluateQuietly returns null when the launch-locked flag is OFF", async () => {
    const flags = { isEnabled: () => false };
    const svc = new MarketplaceAcquisitionEvaluateService(flags as never);
    const out = await svc.evaluateQuietly({ orgId: "o1", patientId: "p1", market: "EG" });
    assert.equal(out, null);
  });

  it("afterLocalRegistration never throws when evaluate fails (fail-open)", async () => {
    const flags = {
      isEnabled: () => {
        throw new Error("flags down");
      },
    };
    const svc = new MarketplaceAcquisitionEvaluateService(flags as never);
    assert.doesNotThrow(() => {
      svc.afterLocalRegistration({ orgId: "o1", patientId: "p1" });
    });
    await new Promise((r) => setTimeout(r, 20));
  });

  it("has no send method and no MessagingHub import", () => {
    const svc = new MarketplaceAcquisitionEvaluateService({ isEnabled: () => false } as never);
    assert.equal(typeof (svc as { dispatchSend?: unknown }).dispatchSend, "undefined");
    assert.equal(typeof (svc as { send?: unknown }).send, "undefined");
    const src = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "marketplace-acquisition-evaluate.service.ts"),
      "utf8",
    ) as string;
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /from ["'][^"']*messaging|MessagingHub|sendWhatsApp|\.sentAt\b/);
  });
});
