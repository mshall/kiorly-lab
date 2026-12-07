import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";

export const MARKETPLACE_ACQUISITION_FLAG = "lab.marketplace_acquisition";

export type AcquisitionEligibilityScaffold = {
  eligible: boolean;
  reasons: string[];
  nextState: string;
  requiresGuardian: boolean;
};

/**
 * ADR-110 Lab adapter (evaluate-only).
 *
 * Mirrors Clinic `MarketplaceAcquisitionService.evaluateQuietly`: flag OFF (default)
 * → null; never blocks care; never sends WhatsApp/SMS / never calls MessagingHub.
 * Full `@kiorex/engines` patientMarketplaceAcquisition parity lands when Lab pins
 * engines ≥ 0.15; until then ON + eligible path stays a fail-closed scaffold.
 */
@Injectable()
export class MarketplaceAcquisitionEvaluateService {
  private readonly log = new Logger(MarketplaceAcquisitionEvaluateService.name);

  constructor(@Optional() @Inject(FeatureFlagsService) private readonly flags?: FeatureFlagsService) {}

  afterLocalRegistration(input: {
    orgId: string;
    patientId: string;
    market?: string;
    dob?: Date | null;
    phoneVerified?: boolean;
  }): void {
    void this.evaluateQuietly(input).catch((e) => {
      this.log.warn(`marketplace acquisition evaluate skipped: ${(e as Error)?.message ?? e}`);
    });
  }

  async evaluateQuietly(input: {
    orgId: string;
    patientId: string;
    market?: string;
    dob?: Date | null;
    phoneVerified?: boolean;
  }): Promise<AcquisitionEligibilityScaffold | null> {
    try {
      if (!this.flags?.isEnabled(MARKETPLACE_ACQUISITION_FLAG, { orgId: input.orgId, market: input.market })) {
        return null;
      }
      const engines = await import("@kiorex/engines").catch(() => null);
      const pma = (engines as { patientMarketplaceAcquisition?: {
        mergeAcquisitionConfig: (p?: object) => { enabled: boolean; operatingMode: string };
        evaluateAcquisitionEligibility: (i: Record<string, unknown>) => AcquisitionEligibilityScaffold;
      } } | null)?.patientMarketplaceAcquisition;
      if (!pma) {
        this.log.warn("marketplace acquisition evaluate: engines PMA unavailable; returning not-eligible scaffold");
        return {
          eligible: false,
          reasons: ["ACQUISITION_DISABLED"],
          nextState: "NOT_ELIGIBLE",
          requiresGuardian: false,
        };
      }
      const cfg = pma.mergeAcquisitionConfig({ enabled: true, operatingMode: "CONSENT_BASED" });
      return pma.evaluateAcquisitionEligibility({
        config: cfg,
        marketCode: (input.market ?? "EG").toUpperCase(),
        vertical: "LAB",
        dateOfBirth: input.dob ? input.dob.toISOString().slice(0, 10) : null,
        contactVerified: input.phoneVerified !== false,
        messagingConsentForInviteChannel: false,
        priorInvitationCount: 0,
        patientOptedOut: false,
        alreadyLinkedToKiorex: false,
      });
    } catch (e) {
      this.log.warn(`marketplace acquisition evaluate failed open: ${(e as Error)?.message ?? e}`);
      return null;
    }
  }
}
