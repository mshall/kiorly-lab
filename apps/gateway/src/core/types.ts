/** ASTM and HL7 over TCP or serial; FILE_CSV and FILE_XML from a watched folder; POCT1A (optional) over TCP. The Lab API parses all of them. */
export type Protocol = "HL7_V2" | "ASTM_E1394" | "FILE_CSV" | "FILE_XML" | "POCT1A";
export const PROTOCOLS: readonly Protocol[] = ["HL7_V2", "ASTM_E1394", "FILE_CSV", "FILE_XML", "POCT1A"];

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
