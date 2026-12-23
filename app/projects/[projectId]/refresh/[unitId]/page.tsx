/** Sends the old Refresh address to the unit's Cards tab, which took its place. */

import { redirect } from "next/navigation"

/** Resolves the route segments and redirects. */
export default async function UnitRefreshPage({
  params,
}: {
  params: Promise<{ projectId: string; unitId: string }>
}) {
  const { projectId, unitId } = await params
  redirect(`/projects/${encodeURIComponent(projectId)}/learn/${encodeURIComponent(unitId)}?tab=cards`)
}
