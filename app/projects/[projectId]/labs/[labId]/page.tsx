/** Opens one lab. */

import { LabView } from "@/components/labs/lab-view"

/** Resolves the Next.js 16 route segments and renders the lab. */
export default async function LabPage({ params }: { params: Promise<{ projectId: string; labId: string }> }) {
  const { projectId, labId } = await params
  return <LabView key={labId} projectId={projectId} labId={labId} />
}
