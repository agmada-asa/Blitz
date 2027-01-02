/** Opens one project learning citation in a standalone source reader. */
import { SourceReader } from "@/components/chat/source-pane"
import type { Id } from "@/convex/_generated/dataModel"

/** Resolves a learning citation from its project, source, and optional locator. */
export default async function LearningSourcePage({
  searchParams,
}: {
  searchParams: Promise<{
    projectId?: string
    sourceId?: string
    locator?: string
  }>
}) {
  const { projectId, sourceId, locator } = await searchParams
  if (!projectId || !sourceId)
    return <p className="p-6">Open a citation from a learning path to read its source.</p>
  return (
    // Above a phone's navigation bar, which would cover the buttons at the bottom.
    <main className="flex h-[calc(100svh-68px-var(--window-strip)-env(safe-area-inset-bottom))] min-h-0 flex-col md:h-svh">
      <SourceReader
        closeElsewhere
        selection={{
          kind: "learning",
          projectId: projectId as Id<"projects">,
          sourceId: sourceId as Id<"sources">,
          filename: "Source",
          locator,
        }}
      />
    </main>
  )
}
