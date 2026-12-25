import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { PrismaService } from "../../prisma/prisma.service";
import { reconcile, type RawCounts } from "./traceability-reconciliation.core";

/** G01 S08: read-only reconciliation of orders, items, specimens, custody, results and report versions for a creation window. One statement, exact counts. */
@Injectable()
export class TraceabilityReconciliationService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async run(u: AuthUser, from: Date, to: Date) {
    const labs = u.labIds.length ? Prisma.sql`AND o."labId" IN (${Prisma.join(u.labIds)})` : Prisma.empty;
    const ord = Prisma.sql`"LabOrder" o WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs}`;
    const [r] = await this.prisma.$queryRaw<Record<string, bigint>[]>`
      SELECT
        (SELECT count(*) FROM ${ord}) AS orders,
        (SELECT count(*) FROM "OrderItem" i JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs}) AS items,
        (SELECT count(*) FROM "Specimen" s JOIN "LabOrder" o ON o.id = s."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs}) AS specimens,
        (SELECT count(*) FROM "Result" r JOIN "OrderItem" i ON i.id = r."orderItemId" JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs}) AS results,
        (SELECT count(*) FROM "ReportVersion" v JOIN "LabOrder" o ON o.id = v."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs}) AS "reportVersions",
        (SELECT count(*) FROM "ReleaseRecord" rr JOIN "ReportVersion" v ON v.id = rr."reportVersionId" JOIN "LabOrder" o ON o.id = v."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs}) AS "releaseRecords",
        (SELECT count(*) FROM "OrderItem" i JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} AND i."specimenId" IS NULL AND i.status::text <> 'CANCELLED') AS "itemsWithoutSpecimen",
        (SELECT count(*) FROM "OrderItem" i JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} AND i."specimenId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Specimen" s WHERE s.id = i."specimenId")) AS "itemsWithMissingSpecimen",
        (SELECT count(*) FROM "Specimen" s JOIN "LabOrder" o ON o.id = s."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} AND s."parentSpecimenId" IS NULL AND s.status::text <> 'REJECTED' AND NOT EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."specimenId" = s.id)) AS "specimensWithoutItem",
        (SELECT count(*) FROM "Specimen" s JOIN "LabOrder" o ON o.id = s."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} AND s.status::text <> 'PENDING_COLLECTION' AND NOT EXISTS (SELECT 1 FROM "CustodyEvent" c WHERE c."specimenId" = s.id)) AS "startedSpecimensWithoutCustody",
        (SELECT count(*) FROM "Result" r JOIN "OrderItem" i ON i.id = r."orderItemId" JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} AND r.status::text = 'RELEASED' AND r."releasedReportVersionId" IS NULL) AS "releasedResultsWithoutVersion",
        (SELECT count(*) FROM "Result" r JOIN "OrderItem" i ON i.id = r."orderItemId" JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} AND r.status::text = 'RELEASED' AND NOT EXISTS (SELECT 1 FROM "ReleaseRecord" rr WHERE rr."reportVersionId" = r."releasedReportVersionId")) AS "releasedResultsWithoutReleaseRecord"`;
    const by = async (sql: Prisma.Sql) => Object.fromEntries((await this.prisma.$queryRaw<{ k: string; n: bigint }[]>(sql)).map((x) => [x.k, Number(x.n)]));
    const specimensByStatus = await by(Prisma.sql`SELECT s.status::text AS k, count(*) AS n FROM "Specimen" s JOIN "LabOrder" o ON o.id = s."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} GROUP BY 1`);
    const resultsByStatus = await by(Prisma.sql`SELECT r.status::text AS k, count(*) AS n FROM "Result" r JOIN "OrderItem" i ON i.id = r."orderItemId" JOIN "LabOrder" o ON o.id = i."orderId" WHERE o."orgId" = ${u.orgId} AND o."createdAt" >= ${from} AND o."createdAt" < ${to} ${labs} GROUP BY 1`);
    const n = (k: string) => Number(r![k]);
    const raw: RawCounts = {
      orders: n("orders"), items: n("items"), specimens: n("specimens"), results: n("results"), reportVersions: n("reportVersions"), releaseRecords: n("releaseRecords"),
      specimensByStatus, resultsByStatus, itemsWithoutSpecimen: n("itemsWithoutSpecimen"), itemsWithMissingSpecimen: n("itemsWithMissingSpecimen"), specimensWithoutItem: n("specimensWithoutItem"),
      startedSpecimensWithoutCustody: n("startedSpecimensWithoutCustody"), releasedResultsWithoutVersion: n("releasedResultsWithoutVersion"), releasedResultsWithoutReleaseRecord: n("releasedResultsWithoutReleaseRecord"),
    };
    return { window: { from: from.toISOString(), to: to.toISOString() }, ...reconcile(raw) };
  }
}
