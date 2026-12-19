/**
 * Runs an adaptive drill for a project, for one unit with `?unit=`, only on
 * weak topics with `?focus=weak`, or only on chosen concepts with
 * `?concepts=<id>,<id>` (what a refresher flagged for practice).
 */

import { DrillSession } from "@/components/practice/drill-session"

/** Most concepts a drill link may name; matches the `practice.drill` limit. */
const MAX_LINKED_CONCEPTS = 30

/**
 * Reads a comma-separated list of concept IDs, dropping anything that is not
 * an ID so a hand-edited link cannot reach the query with junk. A link that
 * repeats `concepts=` arrives as an array, and its lists are joined.
 */
function conceptIdsFrom(value: string | string[] | undefined): string[] | undefined {
  const ids = [value ?? ""]
    .flat()
    .flatMap((list) => list.split(","))
    .map((id) => id.trim())
    .filter((id) => /^[A-Za-z0-9]{1,64}$/.test(id))
    .slice(0, MAX_LINKED_CONCEPTS)
  return ids.length ? ids : undefined
}

/** Resolves route parameters and renders the drill. */
export default async function DrillPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ unit?: string; focus?: string; concepts?: string | string[] }>
}) {
  const [{ projectId }, query] = await Promise.all([params, searchParams])
  return (
    <DrillSession
      projectId={projectId}
      unitId={query.unit}
      focus={query.focus === "weak" ? "weak" : undefined}
      conceptIds={conceptIdsFrom(query.concepts)}
    />
  )
}
