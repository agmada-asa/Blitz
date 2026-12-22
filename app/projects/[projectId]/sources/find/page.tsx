/**
 * Opens Find sources for a project. `?research=` reopens a research request;
 * `?unit=` picks the unit approved sources are added to.
 */

import { FindSources } from "@/components/projects/project-sources-workspace"

/** Resolves the route and renders the Find sources page. */
export default async function FindSourcesPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>
  searchParams: Promise<{ research?: string; unit?: string }>
}) {
  const [{ projectId }, { research, unit }] = await Promise.all([params, searchParams])
  return <FindSources projectId={projectId} requestId={research} unitId={unit} />
}
