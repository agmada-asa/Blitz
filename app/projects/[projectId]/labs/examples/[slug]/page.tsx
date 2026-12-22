/** Opens an example lab to try before adding it to a module. */

import { notFound } from "next/navigation"

import { ExampleView } from "@/components/labs/example-view"
import { LAB_EXAMPLES } from "@/lib/labs/examples"

/** Resolves the Next.js 16 route segments and renders the example. */
export default async function LabExamplePage({ params }: { params: Promise<{ projectId: string; slug: string }> }) {
  const { projectId, slug } = await params
  const example = LAB_EXAMPLES.find((candidate) => candidate.slug === slug)
  if (!example) notFound()
  return <ExampleView projectId={projectId} example={example} />
}
