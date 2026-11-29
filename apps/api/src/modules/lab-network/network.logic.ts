/** Pure rules of the Lab Network (ADR-089). */
export type Money = number;
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Invoice status from confirmed money: payments and credits both reduce what is owed. A raised dispute marks it DISPUTED until resolved. */
export function invoiceStatus(total: Money, confirmedPaid: Money, credited: Money, openDisputes: number, voided = false): "ISSUED" | "PARTIALLY_PAID" | "PAID" | "DISPUTED" | "VOID" {
  if (voided) return "VOID";
  if (openDisputes > 0) return "DISPUTED";
  const settled = round2(confirmedPaid + credited);
  if (settled >= total && total >= 0) return "PAID";
  return settled > 0 ? "PARTIALLY_PAID" : "ISSUED";
}
export const outstanding = (total: Money, confirmedPaid: Money, credited: Money): Money => Math.max(0, round2(total - confirmedPaid - credited));

/** Who may do what to a referral. The sender creates, sends, cancels and recollects; the performing lab accepts, rejects, receives and fails. */
export type ReferralStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED" | "RECEIVED" | "RETURNED" | "FAILED" | "CANCELLED";
export type ReferralAction = "SEND" | "CANCEL" | "ACCEPT" | "REJECT" | "RECEIVE" | "FAIL" | "RETURN";
const T: Record<ReferralStatus, Partial<Record<ReferralAction, ReferralStatus>>> = {
  DRAFT: { SEND: "SENT", CANCEL: "CANCELLED" },
  SENT: { ACCEPT: "ACCEPTED", REJECT: "REJECTED", CANCEL: "CANCELLED" },
  ACCEPTED: { RECEIVE: "RECEIVED", FAIL: "FAILED", CANCEL: "CANCELLED" },
  RECEIVED: { RETURN: "RETURNED", FAIL: "FAILED" },
  RETURNED: {}, REJECTED: {}, FAILED: {}, CANCELLED: {},
};
export const nextReferralStatus = (from: ReferralStatus, a: ReferralAction): ReferralStatus | null => T[from][a] ?? null;
export const referralActor = (a: ReferralAction): "SENDER" | "PERFORMER" | "SYSTEM" => (["SEND", "CANCEL"].includes(a) ? "SENDER" : a === "RETURN" ? "SYSTEM" : "PERFORMER");
