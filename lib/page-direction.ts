/**
 * Works out which way a page change goes, so a page further in arrives from the
 * right and the way back from the left. Tabs go in the direction of the one
 * pressed.
 */

/** Places at the same level, in the order their tabs are drawn. */
const ROWS: readonly (readonly string[])[] = [
  ["", "chat", "notifications", "settings"],
  ["", "practice", "cards", "labs", "sources", "listen"],
]

/** Splits an address into its parts, without its query. */
function parts(pathname: string): string[] {
  return pathname.split("/").filter(Boolean)
}

/** Finds a page's place among its tabs, or -1 for one that isn't a tab. */
function tabPlace(path: readonly string[]): { row: string; place: number } {
  if (path.length <= 1) return { row: "app", place: ROWS[0]!.indexOf(path[0] ?? "") }
  if (path[0] === "projects" && path.length <= 3)
    return { row: path[1]!, place: ROWS[1]!.indexOf(path[2] ?? "") }
  return { row: "", place: -1 }
}

/**
 * Compares two addresses.
 * @param from The page being left.
 * @param to The page being opened.
 * @returns `back` when the new page is nearer the start, `forward` otherwise.
 */
export function pageDirection(from: string, to: string): "forward" | "back" {
  const [before, after] = [parts(from), parts(to)]
  const [a, b] = [tabPlace(before), tabPlace(after)]
  if (a.row && a.row === b.row && a.place >= 0 && b.place >= 0) return b.place < a.place ? "back" : "forward"
  return after.length < before.length ? "back" : "forward"
}
