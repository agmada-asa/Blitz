/**
 * The fold under a drawn figure that shows the source it was made from. Diagrams,
 * graphs and visual blocks share it, with the arrow Blitz's other folding lists use.
 * Its spacing is `.markdown-diagram-source` in `app/globals.css`.
 */

import type { ReactNode } from "react"

import { ArrowDownIcon } from "@/components/ui/icon"

/**
 * Renders the closed fold; its arrow points right, and down once it is open.
 * @param label What opening it shows, such as "View source".
 * @param children The source.
 */
export function SourceDetails({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group/source markdown-diagram-source">
      <summary>
        {label}
        <ArrowDownIcon
          size={15}
          aria-hidden="true"
          className="shrink-0 -rotate-90 transition-transform group-open/source:rotate-0 motion-reduce:transition-none"
        />
      </summary>
      {children}
    </details>
  )
}
