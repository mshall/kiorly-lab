/**
 * Structured logs without PHI. Only primitive values pass; known PHI-bearing keys are dropped and any string that looks like an
 * HL7/ASTM payload is replaced. Callers still must not pass payloads: this is the second line of defence, not the first.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;
export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

const DENY_KEYS = /^(payload|raw|body|text|message|patient|patientid|name|dob|value|valuetext|specimen|specimenid|barcode|key|secret|token|authorization|code_?word|otp|enrolmentcode|enrolmentcode)$/i;
const LOOKS_LIKE_MESSAGE = /(^MSH\||\x0b|\x1c|\x02|\x03|\r|\|[^|]*\|[^|]*\|)/; // control characters, carriage returns, or three or more pipe fields
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function scrub(fields: LogFields = {}): LogFields {
  const out: LogFields = {};
  for (const [k, v] of Object.entries(fields)) {
    if (DENY_KEYS.test(k)) continue;
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = LOOKS_LIKE_MESSAGE.test(v) ? "[redacted]" : v.slice(0, 200);
    else if (v instanceof Error) out[k] = v.name;
  }
  return out;
}

export function createLogger(opts: { level?: LogLevel; sink?: (line: string) => void; now?: () => Date } = {}): Logger {
  const min = ORDER[opts.level ?? "info"];
  const sink = opts.sink ?? ((l: string) => process.stdout.write(l + "\n"));
  const now = opts.now ?? (() => new Date());
  const emit = (level: LogLevel) => (event: string, fields?: LogFields) => {
    if (ORDER[level] < min) return;
    sink(JSON.stringify({ ts: now().toISOString(), level, event, ...scrub(fields) }));
  };
  return { debug: emit("debug"), info: emit("info"), warn: emit("warn"), error: emit("error") };
}

export const nullLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
