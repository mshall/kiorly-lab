export type Protocol = "HL7_V2" | "ASTM_E1394";

/** What the agent hands to the durable queue. `payload` is the exact text that will be uploaded (and hashed). */
export interface InboundMessage {
  instrumentId: string;
  protocol: Protocol;
  payload: string;
  receivedAt: string;
  source: string;
}

export interface QueueEntry extends InboundMessage {
  seq: number;
  /** sha256 of instrumentId + NUL + payload; also the upload idempotency key. */
  hash: string;
  attempts: number;
  firstFailureAt?: string;
}
