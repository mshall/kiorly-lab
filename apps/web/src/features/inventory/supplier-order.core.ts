/** Pure rules of the public supplier order page (contracts 1.45.0, the 1.43.0 link; Lab copy of kiorly-pharmacy 70c3e1f); unit-tested without a browser. */
export type SupplierAction = "ACCEPT" | "DECLINE" | "PROPOSE_CHANGES";
export interface OrderLine { lineId: string; description: string; quantity: number; unit?: string; unitPrice?: string }
export interface SupplierOrderView {
  reference: string; documentKind?: string; buyer: { name: string; phone?: string }; linkStatus: "ACTIVE" | "RESPONDED"; expiresAt: string; issuedAt?: string;
  requestedDeliveryDate?: string | null; deliveryAddress?: { name: string; line1?: string; city?: string; phone?: string }; currency?: string; total?: string; lines: OrderLine[];
  response?: { action: SupplierAction; at: string; reason?: string; proposedDeliveryDate?: string; lines?: Array<{ lineId: string; quantity: number }>; decision?: "PENDING" | "APPROVED" | "REJECTED" };
}
export const LINK_ERRORS = ["LINK_INVALID", "LINK_EXPIRED", "LINK_REVOKED", "LINK_USED", "FEATURE_DISABLED", "VALIDATION_FAILED"] as const;
/** i18n key for an API error code; anything unknown (including the network) is a generic error. */
export const errorKey = (code: string | undefined): string => (LINK_ERRORS as readonly string[]).includes(code ?? "") ? `supLink.err.${code}` : "supLink.err.GENERIC";

/** Builds the one answer the contract accepts, or the i18n key of what is missing. Only changed lines are proposed. */
export function buildAnswer(action: SupplierAction, form: { reason?: string; date?: string; qty?: Record<string, string> }, lines: OrderLine[], idempotencyKey: string):
  { ok: true; body: Record<string, unknown> } | { ok: false; error: string } {
  if (action === "ACCEPT") return { ok: true, body: { idempotencyKey, action } };
  if (action === "DECLINE") {
    const reason = (form.reason ?? "").trim();
    if (!reason) return { ok: false, error: "supLink.needReason" };
    return { ok: true, body: { idempotencyKey, action, reason: reason.slice(0, 500) } };
  }
  const changed: Array<{ lineId: string; quantity: number }> = [];
  for (const l of lines) {
    const raw = form.qty?.[l.lineId];
    if (raw === undefined || raw.trim() === "") continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) return { ok: false, error: "supLink.badQty" };
    if (n !== l.quantity) changed.push({ lineId: l.lineId, quantity: n });
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(form.date ?? "") ? form.date : undefined;
  if (!changed.length && !date) return { ok: false, error: "supLink.needChange" };
  const reason = (form.reason ?? "").trim();
  return { ok: true, body: { idempotencyKey, action, ...(changed.length ? { lines: changed } : {}), ...(date ? { proposedDeliveryDate: date } : {}), ...(reason ? { reason: reason.slice(0, 500) } : {}) } };
}
/** A fresh key per answer attempt; the same key is reused when the network fails so a retry replays instead of conflicting. */
export const newAnswerKey = (rand: () => string = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)) => `sup-${rand()}`.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 64);
