// Pure matching for the command palette. Commands come from the shell's already role-filtered navigation, so the palette grants nothing.
export interface Command { id: string; label: string; group?: string; keywords?: string; run: () => void }

const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ًͯ-ٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");

/** Every typed word must appear in the label, group or keywords; labels that start with the query come first. */
export function filterCommands(commands: Command[], query: string): Command[] {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  if (!words.length) return commands;
  const hit = commands.filter((c) => { const hay = fold(`${c.label} ${c.group ?? ""} ${c.keywords ?? ""}`); return words.every((w) => hay.includes(w)); });
  const first = (c: Command) => (fold(c.label).startsWith(words[0]) ? 0 : 1);
  return hit.sort((a, b) => first(a) - first(b));
}
