// Append-only history (AuditLog rows are never rewritten) keeps the names it was written with. Readers of the latest
// snapshot or marker match the Kiorly name and the previous spelling; writers use the Kiorly name only.
export const withPreviousSpelling = (v: string): string[] => [v, v.replace(/kiorly/g, "kiorex").replace(/Kiorly/g, "Kiorex")];
