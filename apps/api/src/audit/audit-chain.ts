import { createHash } from "node:crypto";

/**
 * E48 audit hash chain (pure functions). chain_i = SHA-256(chain_{i-1} + "\n" + canonical(row_i)), chain_0 = 64 zeros, rows in (at, id) order.
 * A seal checkpoints the chain at some row; sealHash covers the checkpoint and links to the previous seal.
 * Honest limit: this proves the log was not edited, removed from or back-filled BEFORE a seal by anyone who did not also rewrite every later seal.
 * Someone with full database write access could rewrite both; an external anchor of the head hash (GET /audit-logs/integrity) closes that.
 */
export const GENESIS = "0".repeat(64);
export interface ChainRow { id: string; orgId: string; actorId: string | null; action: string; entityType: string; entityId: string; meta: unknown; at: Date }

/** JSON with sorted keys so the same data always hashes the same, whatever the database returns. */
export function stableStringify(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const canonicalRow = (r: ChainRow): string => [r.id, r.orgId, r.actorId ?? "", r.action, r.entityType, r.entityId, stableStringify(r.meta), r.at.toISOString()].join("\u001f");
export const nextChain = (prev: string, r: ChainRow): string => sha256(`${prev}\n${canonicalRow(r)}`);

export interface SealCore { orgId: string; seq: number; rowCount: number; lastAuditId: string; lastAt: Date; headHash: string; prevSealHash: string | null }
export const sealHashOf = (s: SealCore): string => sha256(["seal", s.orgId, s.seq, s.rowCount, s.lastAuditId, s.lastAt.toISOString(), s.headHash, s.prevSealHash ?? ""].join("|"));
