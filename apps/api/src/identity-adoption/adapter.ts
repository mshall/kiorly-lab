/**
 * Canonical identity adoption (Universal Identity Framework). Describes Laboratory records in the shared contract shape.
 * Read only: Laboratory ids stay authoritative and nothing is linked or written.
 */
import type { PrismaClient } from "../generated/prisma/client";
import { assumedAuthority, licences, type LocalIdentityRecord } from "@kiorly/contracts";

const rec = (r: Omit<LocalIdentityRecord, "contractVersion" | "product">): LocalIdentityRecord => ({ contractVersion: "1", product: "LAB", ...r });
const PROFESSIONAL = ["PROFESSIONAL_LICENCE", "SYNDICATE_REGISTRATION"];

/** `issuer` is the Passport issuer; without it account subjects are left out. */
export async function labIdentityRecords(prisma: PrismaClient, issuer?: string, orgId?: string): Promise<LocalIdentityRecord[]> {
  const tenants = await prisma.tenant.findMany({ where: orgId ? { id: orgId } : {}, select: { id: true, name: true, marketCode: true }, orderBy: { id: "asc" } });
  const out: LocalIdentityRecord[] = [];
  for (const t of tenants) {
    const market = t.marketCode;
    out.push(rec({ kind: "ORGANIZATION", localOrgId: t.id, localId: t.id, market, nameEn: t.name, licences: [] }));
    const labs = await prisma.lab.findMany({ where: { orgId: t.id }, select: { id: true, name: true, licenceNo: true }, orderBy: { id: "asc" } });
    const verifications = await prisma.facilityVerification.findMany({ where: { orgId: t.id }, select: { labId: true, licenceAuthority: true, licenceNo: true, licenceExpiresAt: true } });
    for (const l of labs) {
      // The platform-reviewed licence, when there is one, carries its authority; the lab's own field does not.
      const v = verifications.find((x) => x.labId === l.id && x.licenceNo);
      out.push(rec({
        kind: "FACILITY", localOrgId: t.id, localId: l.id, market, nameEn: l.name, parentLocalId: t.id, classification: "LABORATORY",
        licences: v ? licences(v.licenceAuthority ?? assumedAuthority.facility(market), v.licenceNo, v.licenceExpiresAt) : licences(assumedAuthority.facility(market), l.licenceNo),
      }));
    }
    const credentials = await prisma.staffCredential.findMany({ where: { orgId: t.id, kind: { in: PROFESSIONAL }, status: { notIn: ["REVOKED", "REJECTED"] } }, select: { staffId: true, issuer: true, number: true, expiresOn: true }, orderBy: { enteredAt: "asc" } });
    const staff = await prisma.staffUser.findMany({
      where: { orgId: t.id, OR: [{ role: { in: ["LAB_DIRECTOR", "AUTHORIZED_SIGNATORY"] } }, { signatoryLicenceNo: { not: null } }, { id: { in: credentials.map((c) => c.staffId) } }] },
      select: { id: true, displayName: true, role: true, subject: true, signatoryLicenceNo: true, signatoryLicenceExpiresAt: true },
      orderBy: { id: "asc" },
    });
    for (const s of staff) {
      const held = credentials.filter((c) => c.staffId === s.id).flatMap((c) => licences(c.issuer, c.number, c.expiresOn));
      out.push(rec({
        kind: "PRACTITIONER", localOrgId: t.id, localId: s.id, market, nameEn: s.displayName, classification: s.role,
        licences: held.length ? held : licences(assumedAuthority.syndicate(market, "LABORATORY"), s.signatoryLicenceNo, s.signatoryLicenceExpiresAt),
        ...(issuer && s.subject ? { account: { issuer, subject: s.subject } } : {}),
      }));
    }
  }
  return out;
}
