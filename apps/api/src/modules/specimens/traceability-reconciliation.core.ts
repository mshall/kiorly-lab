/**
 * G01 S08 (R049): exact count reconciliation of the traceability chain. Pure: turns raw counts into named invariants; no I/O.
 * An invariant is an equation that must hold in a healthy laboratory (expected is always an exact number, never a tolerance).
 */
export interface RawCounts {
  orders: number; items: number; specimens: number; results: number; reportVersions: number; releaseRecords: number;
  specimensByStatus: Record<string, number>; resultsByStatus: Record<string, number>;
  itemsWithoutSpecimen: number; itemsWithMissingSpecimen: number; specimensWithoutItem: number; startedSpecimensWithoutCustody: number;
  releasedResultsWithoutVersion: number; releasedResultsWithoutReleaseRecord: number;
}
export interface Invariant { id: string; description: string; expected: number; actual: number; ok: boolean }

const inv = (id: string, description: string, expected: number, actual: number): Invariant => ({ id, description, expected, actual, ok: expected === actual });
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

export function reconcile(c: RawCounts) {
  const invariants: Invariant[] = [
    inv("SPECIMEN_STATUS_SUM", "specimens per status add up to the specimen total", c.specimens, sum(c.specimensByStatus)),
    inv("RESULT_STATUS_SUM", "results per status add up to the result total", c.results, sum(c.resultsByStatus)),
    inv("ITEM_HAS_SPECIMEN", "every live order item is assigned to a specimen", 0, c.itemsWithoutSpecimen),
    inv("ITEM_SPECIMEN_EXISTS", "no order item points at a specimen that does not exist", 0, c.itemsWithMissingSpecimen),
    inv("SPECIMEN_HAS_ITEM", "every primary, not rejected specimen carries at least one order item", 0, c.specimensWithoutItem),
    inv("CUSTODY_RECORDED", "every specimen that left PENDING_COLLECTION has a custody event", 0, c.startedSpecimensWithoutCustody),
    inv("RELEASED_HAS_VERSION", "every RELEASED result names the signed report version it was released in", 0, c.releasedResultsWithoutVersion),
    inv("RELEASED_HAS_RECORD", "every RELEASED result belongs to a version with a release record", 0, c.releasedResultsWithoutReleaseRecord),
  ];
  return { counts: { orders: c.orders, items: c.items, specimens: { total: c.specimens, byStatus: c.specimensByStatus }, results: { total: c.results, byStatus: c.resultsByStatus }, reportVersions: c.reportVersions, releaseRecords: c.releaseRecords }, invariants, reconciled: invariants.every((i) => i.ok) };
}
