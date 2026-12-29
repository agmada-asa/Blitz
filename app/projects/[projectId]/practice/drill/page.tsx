/**
 * Runs a practice quiz for a project: for one unit with `?unit=`, only on
 * topics of some strengths with `?strength=weak,new`, only on chosen concepts
 * with `?concepts=<id>,<id>`, and with more than ten questions with `?count=`.
 * The address still says "drill", its first name, so older links keep working.
 */

import { DrillSession } from "@/components/practice/drill-session"
import { quizLengthFrom, quizStrengthsFrom } from "@/lib/practice-quiz"

/** Most concepts a quiz link may name; matches the `practice.drill` limit. */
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

/** Resolves route parameters and renders the quiz. */
export default async function PracticeQuizPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{
    unit?: string
    strength?: string | string[]
    count?: string | string[]
    concepts?: string | string[]
    /** How links named weak topics before `strength`. */
    focus?: string
  }>
}) {
  const [{ projectId }, query] = await Promise.all([params, searchParams])
  return (
    <DrillSession
      projectId={projectId}
      unitId={query.unit}
      strengths={quizStrengthsFrom(query.strength ?? (query.focus === "weak" ? "weak" : undefined))}
      conceptIds={conceptIdsFrom(query.concepts)}
      length={quizLengthFrom(query.count)}
    />
  )
}
