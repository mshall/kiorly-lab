/**
 * Original unit text -> UCUM code, for the structured results sent to the patient wallet (contracts 1.17/1.18 `ucumUnit`). An explicit allow-list of common laboratory
 * units. An unknown unit has NO ucumUnit (the field is omitted, the original unit still travels): nothing here guesses. Not a clinically validated terminology service;
 * pathologist review of the list is a founder gate (NH-LB-005/027).
 */
const norm = (u: string) => u.normalize("NFKC").replace(/\s+/g, "").replace(/[µμ]/g, "u").toLowerCase();
const T = new Map<string, string>();
const add = (ucum: string, ...texts: string[]) => { for (const t of [ucum, ...texts]) T.set(norm(t), ucum); };
add("g/dL"); add("g/L"); add("mg/dL"); add("mg/L"); add("ug/dL"); add("ug/L"); add("ng/mL"); add("ng/dL"); add("pg/mL"); add("ug/mL"); add("mg/mL");
add("mmol/L", "mmol/l", "meq/L"); add("umol/L"); add("nmol/L"); add("pmol/L"); add("mol/L");
add("U/L", "u/l"); add("[IU]/L", "IU/L", "iu/l"); add("[IU]/mL", "IU/mL"); add("m[IU]/L", "mIU/L"); add("u[IU]/mL", "uIU/mL", "mIU/mL"); add("kU/L");
add("10*3/uL", "x10^3/uL", "10^3/uL", "k/uL", "x10*3/uL", "10*9/L", "x10^9/L", "10^9/L"); add("10*6/uL", "x10^6/uL", "10^6/uL", "10*12/L", "x10^12/L", "10^12/L"); add("/uL", "cells/uL");
add("%", "percent"); add("fL"); add("pg"); add("g/dL"); add("mm/h", "mm/hr"); add("s", "sec", "seconds"); add("min");
add("mL/min/{1.73_m2}", "mL/min/1.73m2", "ml/min/1.73 m2"); add("mosm/kg", "mOsm/kg"); add("ratio", "{ratio}");
export function ucumFor(unit: string | null | undefined): string | undefined {
  if (!unit) return undefined;
  return T.get(norm(unit));
}
