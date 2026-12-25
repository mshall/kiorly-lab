import { guidesForPersonas, guidesFromMarkdown, type Guide } from "@kiorly/ui-components/guides";

/**
 * Lab side of the KFB guide viewer. The viewer and its model live in `@kiorly/ui-components/guides` (shared-components rule);
 * only the role-to-persona map and the guide data stay here. Source: `Docs/guides/lab/{ar,en,fr,es}/<persona>/<name>.md`.
 */
export { toGuideLocale } from "@kiorly/ui-components/guides";

const ALL = null;
/** Which guide personas (approver, collector, reception, technician) a signed-in lab role may see; null = every guide. Roles are `StaffRole` in the API (`auth/rbac.ts`). */
export const ROLE_PERSONAS: Record<string, readonly string[] | null> = {
  OWNER: ALL,
  LAB_DIRECTOR: ALL,
  BRANCH_MANAGER: ALL,
  SUPERVISOR: ALL,
  AUTHORIZED_SIGNATORY: ["approver", "technician"],
  TECHNOLOGIST: ["technician"],
  PHLEBOTOMIST: ["collector"],
  RECEPTION: ["reception"],
  FINANCE: [],
};

/** Unknown role: the safest answer is to show nothing, never everything. */
export function personasForRole(role: string | undefined): readonly string[] | null {
  if (!role) return [];
  return Object.hasOwn(ROLE_PERSONAS, role) ? ROLE_PERSONAS[role]! : [];
}

export function guidesForRole(guides: readonly Guide[], role: string | undefined): Guide[] {
  return guidesForPersonas(guides, personasForRole(role));
}

/** Raw markdown files in, guides out. Files that are not guides (for example `requests.md`) have no `guideId` and are dropped by the parser. */
export function buildGuides(rawTexts: readonly string[]): Guide[] {
  return guidesFromMarkdown(rawTexts);
}
