/** Shows a project's Listen tab: every recording made from it. */

import { ProjectListen } from "@/components/projects/project-audio"

/** Resolves the project segment and renders its recordings. */
export default async function ProjectListenPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return <ProjectListen projectId={projectId} />
}
