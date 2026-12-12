import { Inject, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { providers } from "@kiorly/engines";
import type { AuthUser } from "../auth/auth.types";
import { ProviderPortsService } from "./provider-ports.service";

/**
 * E47 upload malware scanning, fail-closed: only a CLEAN verdict may be stored (providers.malware.isSafeToStore); INFECTED, UNKNOWN and ERROR are refused.
 * OFF by default (no call, no change). With LAB_PROVIDER_MALWARE_SCAN=simulated the engine's FIXTURE scanner answers (EICAR = infected) and the audit row says SIMULATED:
 * that proves the wiring, not that a file is clean, and it is refused in production. A real scanner (clamd) needs host and port configuration that does not exist yet.
 */
@Injectable()
export class UploadScanService {
  constructor(@Inject(ProviderPortsService) private readonly ports: ProviderPortsService) {}

  async assertClean(u: Pick<AuthUser, "orgId" | "staffId">, filename: string, bytes: Buffer): Promise<{ scanned: boolean; provenance?: providers.Provenance }> {
    if (!this.ports.enabled("malware_scan")) return { scanned: false };
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const r = await this.ports.run("malware_scan", providers.malware.malwareFamily, { tenantId: u.orgId, actor: u.staffId }, "scan", {}, (p) => p.scan({ filename, sizeBytes: bytes.length, sha256, bytes }));
    if (!providers.malware.isSafeToStore(r.value)) throw new UnprocessableEntityException({ code: "UPLOAD_REJECTED", verdict: r.value.verdict });
    return { scanned: true, provenance: r.provenance };
  }
}
