/** Opens the refresher for one unit of a module: its taught lesson replayed as flashcards. */

import { RefreshSession } from "@/components/refresh/refresh-session"

/** Resolves the Next.js 16 route segments and renders the Refresh screen. */
export default async function UnitRefreshPage({
  params,
}: {
  params: Promise<{ projectId: string; unitId: string }>
}) {
  const { projectId, unitId } = await params
  return <RefreshSession projectId={projectId} unitId={unitId} />
}
