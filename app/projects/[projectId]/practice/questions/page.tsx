/** Resolves the practice question route and shows a project's questions. */

import { PracticeQuestions } from "@/components/study-session/practice-questions"

/** Renders a project's questions, checked one by one, with an optional topic filter. */
export default async function PracticeQuestionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ topicId?: string }>
}) {
  const [{ projectId }, query] = await Promise.all([params, searchParams])
  // A new project or topic is a new session, so its progress starts afresh.
  return (
    <PracticeQuestions
      key={`${projectId}:${query.topicId ?? ""}`}
      projectId={projectId}
      topicId={query.topicId}
    />
  )
}
