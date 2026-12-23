/** Shows a module's labs: interactive apps the agent makes on request. */

import { LabsHub } from "@/components/labs/labs-hub"

/** Resolves the Next.js 16 project segment and renders Labs. */
export default async function LabsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  return <LabsHub projectId={projectId} />
}
