/**
 * The addresses of projects, units and their tabs. Kept apart from the project
 * pages so that code on every route, such as the share dialogs, can build a
 * link without downloading them.
 */

/** The parts of a project that have a tab. */
export type ProjectTab = "units" | "practice" | "labs" | "sources" | "listen"

/** The parts of a unit that have a tab. */
export type UnitTab = "lesson" | "test" | "cards" | "listen"

/**
 * The address of a project, or of one of its parts.
 * @param projectId The project, escaped for the path.
 * @param tab The part to open; units is the project's own page.
 */
export function projectHref(projectId: string, tab: ProjectTab = "units"): string {
  const base = `/projects/${encodeURIComponent(projectId)}`
  return tab === "units" ? base : `${base}/${tab}`
}

/**
 * The address of a unit, or of one of its parts.
 * @param projectId The project the unit is in.
 * @param unitId The unit.
 * @param tab The part to open; the lesson is the unit's own page.
 */
export function unitHref(projectId: string, unitId: string, tab: UnitTab = "lesson"): string {
  const base = `/projects/${encodeURIComponent(projectId)}/learn/${encodeURIComponent(unitId)}`
  return tab === "lesson" ? base : `${base}?tab=${tab}`
}
