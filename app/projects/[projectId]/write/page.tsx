/** Sends the retired written answers route to the project's Practice tab, where it is now a kind of mock exam. */

import { redirect } from "next/navigation"

/** Redirects old links to Practice. */
export default async function WritePage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  redirect(`/projects/${encodeURIComponent(projectId)}/practice`)
}
