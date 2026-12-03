import type { IngestPipeline } from "../core/pipeline.ts";
import { isAcknowledgeable } from "../core/pipeline.ts";
import type { DuplexLike } from "./stream.ts";

/**
 * Optional POCT1-A adapter (CLSI POCT1-A2 device messaging layer, XML over TCP), behind the same pipeline as every other adapter. FIXTURE-TESTED ONLY:
 * each vendor's DML subset must be confirmed with its specification before any compatibility claim.
 * Every complete `*.R01` message is acknowledged with ACK.R01; only OBS.R01 (observations) is stored and uploaded, and its ACK is AA only after the durable write
 * (AE otherwise, so the device resends). EOT.R01 (end of the device's topic) is answered with END.R01. Hello, status and directive messages carry no results.
 */
const MESSAGE = /<([A-Z]{3}\.R0\d)\b[\s\S]*?<\/\1>/;
const controlId = (m: string) => (/<HDR\.control_id\s+V="([^"]*)"/.exec(m)?.[1] ?? "").replace(/[^\w.-]/g, "");
let seq = 0;
const nextId = () => `kxg-${Date.now().toString(36)}-${(++seq).toString(36)}`;

export const poctAck = (original: string, ok: boolean): string =>
  `<ACK.R01><HDR><HDR.message_type V="ACK.R01"/><HDR.control_id V="${nextId()}"/><HDR.version_id V="POCT1"/></HDR><ACK><ACK.type_cd V="${ok ? "AA" : "AE"}"/><ACK.ack_control_id V="${controlId(original)}"/></ACK></ACK.R01>`;
export const poctEnd = (): string => `<END.R01><HDR><HDR.message_type V="END.R01"/><HDR.control_id V="${nextId()}"/><HDR.version_id V="POCT1"/></HDR><TRM><TRM.reason_cd V="NRM"/></TRM></END.R01>`;

export function attachPoct(stream: DuplexLike, o: { instrumentId: string; pipeline: IngestPipeline; source: string; maxBytes?: number }): void {
  let buf = "";
  let chain: Promise<void> = Promise.resolve();
  stream.onData((chunk) => {
    buf += chunk.toString("utf8");
    if (buf.length > (o.maxBytes ?? 1_000_000)) { buf = ""; stream.close(); return; }
    for (let m = MESSAGE.exec(buf); m; m = MESSAGE.exec(buf)) {
      const msg = m[0];
      const type = m[1]!;
      buf = buf.slice(m.index + msg.length);
      chain = chain.then(async () => {
        if (type === "OBS.R01") {
          const v = await o.pipeline.accept({ instrumentId: o.instrumentId, protocol: "POCT1A", payload: msg, source: o.source });
          stream.write(Buffer.from(poctAck(msg, isAcknowledgeable(v)), "utf8"));
        } else if (type === "EOT.R01") {
          stream.write(Buffer.from(poctAck(msg, true), "utf8"));
          stream.write(Buffer.from(poctEnd(), "utf8"));
        } else if (type !== "ACK.R01") stream.write(Buffer.from(poctAck(msg, true), "utf8"));
      });
    }
  });
}
