"use client"

/** The slide and Word readers, each loaded only when a source of its kind is opened. */

import dynamic from "next/dynamic"

/** Loading copy shared by the readers. */
function ReaderLoading() {
  return (
    <p role="status" className="p-5 text-sm text-muted-foreground">
      Loading original…
    </p>
  )
}

/** Slide reader, loaded only when a PowerPoint source is opened. */
export const SlidesReader = dynamic(
  () => import("@/components/ui/slides-reader").then((mod) => mod.SlidesReader),
  { ssr: false, loading: ReaderLoading }
)

/** Word reader, loaded only when a Word source is opened. */
export const DocumentReader = dynamic(
  () =>
    import("@/components/ui/document-reader").then((mod) => mod.DocumentReader),
  { ssr: false, loading: ReaderLoading }
)
