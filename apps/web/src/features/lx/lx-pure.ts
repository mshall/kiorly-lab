/** Pure helpers of the Lab programme screens (kept free of React so unit tests can load them). */

/** A date input value (YYYY-MM-DD) as an ISO timestamp at midnight UTC; empty stays undefined. */
export const toIso = (d: string): string | undefined => (d ? new Date(`${d}T00:00:00.000Z`).toISOString() : undefined);

/** Splits a free-text list on commas, semicolons and whitespace. */
export const csv = (s: string): string[] => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
