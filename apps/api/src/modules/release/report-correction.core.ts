/**
 * G01 S08 (R046/R047): who must receive a corrected report and how far the correction has got. Pure, no I/O.
 *
 * Affected recipients are facts taken from the superseded versions: every release channel an earlier version went out on, every delivery that was actually sent
 * (patient or referrer, by channel), and the referring doctor when an earlier version was released and a doctor contact is on the order. A recipient is a kind and a
 * channel, never a contact detail. The superseded versions themselves are never touched (S08 "preserve original report").
 */
export type RecipientStatus = "PENDING" | "NOTIFIED" | "FAILED";
export type CorrectionStatus = "PENDING_RELEASE" | "RELEASED_PARTIAL" | "COMPLETE";

export interface RecipientKey { recipientType: string; channel: string }
export interface DeliveryFact { recipientType: string; channel: string; status: "SENT" | "FAILED" }

export interface PriorFacts { releaseChannels: string[]; deliveries: DeliveryFact[]; anyReleased: boolean; hasReferringDoctor: boolean }
export interface CurrentFacts { releaseChannels: string[]; deliveries: DeliveryFact[] }

const key = (r: RecipientKey) => `${r.recipientType}|${r.channel}`;

/** Union of everyone an earlier version reached, in a stable order. */
export function affectedRecipients(prior: PriorFacts): RecipientKey[] {
  const m = new Map<string, RecipientKey>();
  for (const c of prior.releaseChannels) m.set(key({ recipientType: "RELEASE_CHANNEL", channel: c }), { recipientType: "RELEASE_CHANNEL", channel: c });
  for (const d of prior.deliveries) if (d.status === "SENT") m.set(key(d), { recipientType: d.recipientType, channel: d.channel });
  if (prior.anyReleased && prior.hasReferringDoctor) m.set(key({ recipientType: "REFERRING_DOCTOR", channel: "WHATSAPP" }), { recipientType: "REFERRING_DOCTOR", channel: "WHATSAPP" });
  return [...m.values()].sort((a, b) => key(a).localeCompare(key(b)));
}

/** Status of one recipient for the corrected version. The referring doctor is notified by the release itself (the release path sends it for every version above 1). */
export function recipientStatus(r: RecipientKey, cur: CurrentFacts): RecipientStatus {
  if (r.recipientType === "RELEASE_CHANNEL") return cur.releaseChannels.includes(r.channel) ? "NOTIFIED" : "PENDING";
  if (r.recipientType === "REFERRING_DOCTOR") return cur.releaseChannels.length > 0 ? "NOTIFIED" : "PENDING";
  const mine = cur.deliveries.filter((d) => d.recipientType === r.recipientType && d.channel === r.channel);
  if (mine.some((d) => d.status === "SENT")) return "NOTIFIED";
  if (mine.length > 0) return "FAILED";
  return "PENDING";
}

export function correctionStatus(released: boolean, statuses: RecipientStatus[]): CorrectionStatus {
  if (!released) return "PENDING_RELEASE";
  return statuses.every((s) => s === "NOTIFIED") ? "COMPLETE" : "RELEASED_PARTIAL";
}
