import { Controller, ForbiddenException, Get, Inject, Req, ServiceUnavailableException } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import { PrismaService } from "../prisma/prisma.service";
import { hasInternalHealthAccess } from "../common/internal-access";
import { providerStatus } from "../providers/provider-env";
import { leadSigningStatus } from "../providers/lead-signing-status";
import { readLkgStatus } from "../feature-flags/flag-lkg";
import { breakerStatus } from "../common/outbound-breaker";

type HealthReq = { headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };

@ApiTags("health")
@Public()
@Controller("health")
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get("live")
  @ApiOperation({ summary: "Liveness probe" })
  @ApiOkResponse({ schema: { type: "object", properties: { status: { type: "string", example: "ok" } } } })
  live() {
    return { status: "ok", product: "kiorly-lab" };
  }

  @Get("providers")
  @ApiOperation({ summary: "Active mode (mock|real), vendor and readiness of every external provider (no secrets)" })
  providers(@Req() req: HealthReq) {
    // KX-PT-L2: the provider directory is for the VPC / operators, not for the internet
    if (!hasInternalHealthAccess(req)) throw new ForbiddenException({ code: "INTERNAL_ONLY", message: "Provider status is available to internal callers only" });
    return { providers: providerStatus() };
  }

  @Get("ready")
  @ApiOperation({ summary: "Readiness probe (database connectivity)" })
  async ready(@Req() req: HealthReq) {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      // KX-PT-L2: the public answer says only that the process is ready; provider modes, vendors and the lead-signing state go to internal callers
      if (!hasInternalHealthAccess(req)) return { status: "ok", database: "ok" };
      return { status: "ok", database: "ok", providers: providerStatus(), leadSigning: leadSigningStatus(), flagCache: readLkgStatus(), marketplaceBreakers: breakerStatus() };
    } catch {
      throw new ServiceUnavailableException({ status: "degraded", database: "unavailable" });
    }
  }
}
