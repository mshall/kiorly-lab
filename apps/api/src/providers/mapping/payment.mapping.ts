import type { CanonicalEvent } from "../provider-types";
import { genericEvents } from "./generic";

/**
 * Payments in MOCK mode only: the dev webhook simulator posts this generic signed shape (payment.succeeded | payment.failed | payment.expired |
 * refund.succeeded | refund.failed). Real payments go through Kiorly Pay (providers/kiorly-pay.ts); the Lab has no provider wire format any more.
 */
export const paymentMapping = {
  parseWebhook: (json: unknown): CanonicalEvent[] => genericEvents(json, "payment"),
};
