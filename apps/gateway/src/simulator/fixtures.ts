/** Synthetic protocol fixtures. No real patient, no real lab, no vendor message captures. Specimen ids are `SYN-...`. */
const CR = "\r";
const hl7 = (...segs: string[]) => segs.join(CR) + CR;

export const hl7Oru = (o: { control?: string; specimen?: string; code?: string; value?: string; unit?: string; ts?: string } = {}): string => hl7(
  `MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|${o.ts ?? "20261130101500"}||ORU^R01|${o.control ?? "SYN0001"}|P|2.5`,
  "PID|1||SYN-PID-1||Synthetic^Patient",
  `OBR|1||${o.specimen ?? "SYN-SPEC-1"}|CBC`,
  `OBX|1|NM|${o.code ?? "HB"}^Hemoglobin||${o.value ?? "13.5"}|${o.unit ?? "g/dL"}|12.0-15.5|N|||F|||20261130101400`,
  `OBX|2|NM|WBC^White cells||7.2|x10\\S\\9/L|4.0-11.0|N|||F`,
);
export const hl7OruCritical = (): string => hl7Oru({ control: "SYN0002", specimen: "SYN-SPEC-2", value: "5.1" });
export const hl7OruQc = (): string => hl7(
  "MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261130102000||ORU^R01|SYNQC01|P|2.5",
  "OBR|1||QC^LEVEL_1^SYN-LOT|GLU",
  "OBX|1|NM|GLU^Glucose||91|mg/dL|||||F",
);
/** Order message (ORM^O01) as a middleware would send it to the lab system: carried through unchanged, never interpreted by the agent. */
export const hl7Orm = (): string => hl7(
  "MSH|^~\\&|SimMiddleware|LAB|KIORLY|LAB|20261130100000||ORM^O01|SYNORM1|P|2.5",
  "PID|1||SYN-PID-1||Synthetic^Patient",
  "ORC|NW|SYN-SPEC-1",
  "OBR|1|SYN-SPEC-1||CBC",
);
export const hl7Malformed = (): string => "this is not an HL7 message" + CR + "OBX|1|NM|HB";
export const hl7WrongCode = (): string => hl7Oru({ control: "SYN0003", specimen: "SYN-SPEC-1", code: "ZZZ" });
export const hl7WrongUnit = (): string => hl7Oru({ control: "SYN0004", specimen: "SYN-SPEC-1", unit: "mmol/L" });
export const hl7Unmatched = (): string => hl7Oru({ control: "SYN0005", specimen: "SYN-NO-SUCH-SPECIMEN" });

export const astmCbc = (o: { specimen?: string; code?: string; value?: string; unit?: string } = {}): string => [
  "H|\\^&|||SimAnalyzer|||||||P|1|20261130101500",
  "P|1||SYN-PID-1||Synthetic^Patient",
  `O|1|${o.specimen ?? "SYN-SPEC-1"}||^^^CBC|R|20261130101400`,
  `R|1|^^^${o.code ?? "HB"}|${o.value ?? "13.5"}|${o.unit ?? "g/dL"}|12.0-15.5|N||F`,
  "R|2|^^^WBC|7.2|x10^9/L|4.0-11.0|N||F",
  "L|1|N",
].join(CR) + CR;
export const astmQc = (): string => ["H|\\^&|||SimAnalyzer|||||||P|1|20261130102000", "O|1|QC^LEVEL_1^SYN-LOT||^^^GLU|R||||||Q", "R|1|^^^GLU|91|mg/dL||N||F", "L|1|N"].join(CR) + CR;
export const astmMalformed = (): string => ["X|nonsense", "R|1|^^^HB|oops"].join(CR) + CR;
export const astmUnmatched = (): string => astmCbc({ specimen: "SYN-NO-SUCH-SPECIMEN" });
export const astmWrongCode = (): string => astmCbc({ code: "ZZZ" });
export const astmWrongUnit = (): string => astmCbc({ unit: "mmol/L" });

export const FIXTURES = {
  hl7Oru, hl7OruCritical, hl7OruQc, hl7Orm, hl7Malformed, hl7WrongCode, hl7WrongUnit, hl7Unmatched,
  astmCbc, astmQc, astmMalformed, astmUnmatched, astmWrongCode, astmWrongUnit,
} as const;
