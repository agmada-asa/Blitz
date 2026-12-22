/** Resolves a project route and opens its timed test. */

import { TimedTest } from "@/components/study-session/timed-test"

/** Renders a project's timed test with an optional topic filter. */
export default async function TestPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ topicId?: string }>
}) {
  const [{ projectId }, query] = await Promise.all([params, searchParams])
  // A new project or topic is a new test, so its progress starts afresh.
  return (
    <TimedTest
      key={`${projectId}:${query.topicId ?? ""}`}
      projectId={projectId}
      topicId={query.topicId}
    />
  )
}
