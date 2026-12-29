/** Shows a project's Cards tab: each unit's cards. */

import { ProjectCards } from "@/components/projects/project-cards"

/** Resolves the project segment and renders its cards. */
export default async function ProjectCardsPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return <ProjectCards projectId={projectId} />
}
