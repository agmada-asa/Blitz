/**
 * Shows a project's Sources tab. Older links that opened research here, with
 * `?research=` or `?unit=`, go to Find sources.
 */

import { redirect } from "next/navigation"

import { ProjectSourcesWorkspace } from "@/components/projects/project-sources-workspace"

/** Renders Sources for the project identified by this dynamic route. */
export default async function ProjectSourcesPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ research?: string; unit?: string }>
}) {
  const [{ projectId }, { research, unit }] = await Promise.all([params, searchParams])
  if (research || unit) {
    const query = new URLSearchParams()
    if (research) query.set("research", research)
    if (unit) query.set("unit", unit)
    redirect(`/projects/${encodeURIComponent(projectId)}/sources/find?${query}`)
  }
  return <ProjectSourcesWorkspace projectId={projectId} />
}
