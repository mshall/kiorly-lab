import { parsePoct1a, parseResultCsv, parseResultXml } from "./file-parsers";
import { parseAnalyzerMessage, type AnalyzerProtocolName, type ParsedMessage } from "./parsers";

/** One entry point for every analyzer protocol the Lab parses (ASTM, HL7 v2, file drop CSV/XML, POCT1-A). */
export function parseDeviceMessage(protocol: AnalyzerProtocolName, raw: string): ParsedMessage {
  switch (protocol) {
    case "ASTM_E1394":
    case "HL7_V2": return parseAnalyzerMessage(protocol, raw);
    case "FILE_CSV": return parseResultCsv(raw);
    case "FILE_XML": return parseResultXml(raw);
    case "POCT1A": return parsePoct1a(raw);
  }
}
