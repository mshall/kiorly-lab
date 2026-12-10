/**
 * Business days in the organisation's own time zone. Storage stays UTC; a reporting period is a run of local calendar days.
 * Lab has no per-lab time zone column, so the zone follows the organisation's country, which is fixed for life.
 * A country with no single known zone is refused rather than guessed.
 */
const MARKET_ZONES: Record<string, string> = {
  EG: "Africa/Cairo", SA: "Asia/Riyadh", AE: "Asia/Dubai", KW: "Asia/Kuwait", QA: "Asia/Qatar", BH: "Asia/Bahrain", OM: "Asia/Muscat", JO: "Asia/Amman",
};
export const marketTimeZone = (marketCode: string): string | null => MARKET_ZONES[marketCode.toUpperCase()] ?? null;

const DAY_MS = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();
function wall(at: number, timeZone: string): Record<string, number> {
  let f = formats.get(timeZone);
  if (!f) formats.set(timeZone, (f = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  return Object.fromEntries(f.formatToParts(at).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
}

/** The local calendar date (YYYY-MM-DD) of an instant. */
export function localDay(instant: Date, timeZone: string): string {
  const p = wall(instant.getTime(), timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** The first instant of a local calendar date. Where daylight saving skips midnight, the first instant that exists. */
export function dayStart(day: string, timeZone: string): Date {
  const utc = Date.parse(`${day}T00:00:00.000Z`);
  const offset = (at: number) => { const p = wall(at, timeZone); return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - at; };
  const candidates = [utc - offset(utc - DAY_MS), utc - offset(utc + DAY_MS)].sort((a, b) => a - b);
  return new Date(candidates.find((c) => localDay(new Date(c), timeZone) === day) ?? candidates[1]!);
}

export const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);

/** Half-open range of instants covering the local days `from` to `to` inclusive. */
export const periodRange = (from: string, to: string, timeZone: string) => ({ gte: dayStart(from, timeZone), lt: dayStart(nextDay(to), timeZone) });
