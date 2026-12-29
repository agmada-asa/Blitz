"use client"

/** Words or an icon that travel to their next place as the page changes; see `hooks/use-carried.ts`. */

import type { ReactNode } from "react"

import { useCarried } from "@/hooks/use-carried"
import type { CarryStyle } from "@/lib/client/motion"
import { cn } from "@/lib/utils"

/**
 * Renders the part that travels.
 * @param name What it is, such as a project's name. Give the same one to the same thing on the next page.
 * @param how How it moves: `scale` for an icon.
 */
export function Carried({
  name,
  how,
  className,
  children,
}: {
  name: string
  how?: CarryStyle
  className?: string
  children: ReactNode
}) {
  const ref = useCarried<HTMLSpanElement>(name, how)
  return (
    <span ref={ref} className={cn("inline-block min-w-0", className)}>
      {children}
    </span>
  )
}
