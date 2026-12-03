import { connect } from "node:net";
import type { WorklistEntry } from "./client.ts";
import { buildOmlO21 } from "../protocols/host-query.ts";
import { MllpDecoder, frameMllp } from "../protocols/mllp.ts";

/**
 * Orders down to an analyzer that accepts unsolicited orders (HL7 OML^O21 over MLLP, the gateway connects to the device on the analyzer network).
 * Only from the local worklist; the result is the device's acknowledgement code. A refused or unanswered push is retried by the caller on the next refresh.
 */
export async function pushOrder(target: { host: string; port: number }, e: WorklistEntry, opts: { control?: string; timeoutMs?: number } = {}): Promise<"AA" | "AE" | "AR" | "NO_REPLY"> {
  const msg = buildOmlO21(e, opts.control ?? `OML${Date.now().toString(36)}`);
  return new Promise((resolve) => {
    const s = connect(target.port, target.host);
    const dec = new MllpDecoder();
    const done = (v: "AA" | "AE" | "AR" | "NO_REPLY") => { clearTimeout(t); s.destroy(); resolve(v); };
    const t = setTimeout(() => done("NO_REPLY"), opts.timeoutMs ?? 10_000);
    s.once("error", () => done("NO_REPLY"));
    s.on("connect", () => s.write(frameMllp(msg)));
    s.on("data", (d: Buffer) => {
      for (const a of dec.push(d)) {
        const code = /(^|\r)MSA\|(AA|AE|AR|CA|CE|CR)\|/.exec(a)?.[2];
        done(code === "AA" || code === "CA" ? "AA" : code === "AR" || code === "CR" ? "AR" : code ? "AE" : "NO_REPLY");
      }
    });
  });
}
