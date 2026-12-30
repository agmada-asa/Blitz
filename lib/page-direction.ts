/**
 * Works out which way a page change goes. Going to another part of the app
 * follows the navigation, however deep either page is, so its highlight and the
 * page agree. Within a part, a page further in arrives from the right and the
 * way back from the left, and tabs go in the direction of the one pressed.
 */

/** The parts of the app after the Library, in the order the navigation lists them. Any other page is the Library's. */
const SECTIONS: readonly string[] = ["chat", "notifications", "settings"]

/** A project's tabs, in the order they are drawn. */
const PROJECT_TABS: readonly string[] = ["", "practice", "cards", "labs", "sources", "listen"]

/** Splits an address into its parts, without its query. The guide is opened from Settings, so it goes under it. */
function parts(pathname: string): string[] {
  const path = pathname.split("/").filter(Boolean)
  return path[0] === "guide" ? ["settings", ...path] : path
}

/** Finds a page's place among its project's tabs, or -1 for one that isn't a tab. */
function tabPlace(path: readonly string[]): number {
  return path[0] === "projects" && path.length >= 2 && path.length <= 3 ? PROJECT_TABS.indexOf(path[2] ?? "") : -1
}

/**
 * Compares two addresses.
 * @param from The page being left.
 * @param to The page being opened.
 * @returns `back` when the new page is nearer the start, `forward` otherwise.
 */
export function pageDirection(from: string, to: string): "forward" | "back" {
  const [before, after] = [parts(from), parts(to)]
  const sections = SECTIONS.indexOf(after[0] ?? "") - SECTIONS.indexOf(before[0] ?? "")
  if (sections) return sections < 0 ? "back" : "forward"
  const [a, b] = [tabPlace(before), tabPlace(after)]
  if (before[1] === after[1] && a >= 0 && b >= 0) return b < a ? "back" : "forward"
  return after.length < before.length ? "back" : "forward"
}
