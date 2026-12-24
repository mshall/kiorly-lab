import { withPreviousSpelling } from "../../common/contract-wire";
import type { PrismaService } from "../../prisma/prisma.service";

/**
 * Is this lab connected to Kiorly? The same reading the Connect to Kiorly front door uses (`KiorlyConnectService.get`), without the Kiorly pull: a lab is
 * connected when its recorded connection status (latest `kiorly_connect.state` audit snapshot) is APPROVED, or it is a legacy connection (no recorded
 * state, an active KIORLY_BOOKING client, integration mode INTEGRATED). A paused, requested or STANDALONE lab is NOT connected, so no link event reaches Kiorly.
 */
export async function isMarketplaceConnected(prisma: Pick<PrismaService, "tenant" | "integrationClient" | "auditLog">, orgId: string): Promise<boolean> {
  const t = await prisma.tenant.findUnique({ where: { id: orgId }, select: { integrationMode: true } });
  if (!t) return false;
  const row = await prisma.auditLog.findFirst({ where: { orgId, entityType: { in: withPreviousSpelling("KiorlyConnect") }, action: { in: withPreviousSpelling("kiorly_connect.state") } }, orderBy: { at: "desc" }, select: { meta: true } });
  const status = (row?.meta as { status?: string } | null)?.status;
  if (row) return status === "APPROVED" && t.integrationMode === "INTEGRATED";
  return t.integrationMode === "INTEGRATED" && (await prisma.integrationClient.count({ where: { orgId, active: true, source: "KIORLY_BOOKING" } })) > 0;
}
