"use client"

/**
 * The one row Settings is made of: a setting's name with a quieter line under
 * it, and its control on the right. Rows sit straight on the page, divided by
 * thin lines. Search shows one row on its own, with the control working, by
 * drawing its whole section inside `OnlySetting`.
 */

import { createContext, useContext, type ReactNode } from "react"

import { cn } from "@/lib/utils"

/** The title of the one row to draw, or null to draw them all. */
export const OnlySetting = createContext<string | null>(null)

/** Look of a select in a settings row, matching the page's other rounded buttons. */
export const SETTING_SELECT =
  "h-11 rounded-xl border-0 bg-muted px-3.5 text-[15px] dark:bg-muted"

/** Groups rows and draws the lines between them. */
export function SettingList({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-border", className)}>{children}</div>
}

/**
 * Renders one setting.
 * @param titleId Id for the title, for a control labelled by it.
 * @param detailId Id for the detail line, for a control described by it.
 * @param htmlFor The control's id, which makes the text a label for it.
 * @param stack Puts a wide control on its own row on a phone.
 */
export function SettingRow({
  title,
  titleId,
  detail,
  detailId,
  htmlFor,
  stack = false,
  children,
}: {
  title: ReactNode
  titleId?: string
  detail?: ReactNode
  detailId?: string
  htmlFor?: string
  stack?: boolean
  children?: ReactNode
}) {
  const only = useContext(OnlySetting)
  if (only !== null && title !== only) return null
  const text = (
    <>
      <span id={titleId} className="block text-base leading-snug font-medium md:text-[17px]">
        {title}
      </span>
      {detail ? (
        <span id={detailId} className="mt-0.5 block text-[15px] leading-snug text-pretty text-muted-foreground">
          {detail}
        </span>
      ) : null}
    </>
  )
  return (
    <div
      // How a link to one setting finds it (`components/settings/open-at.tsx`).
      data-setting={typeof title === "string" ? title : undefined}
      className={cn(
        "flex min-h-18.5 items-center gap-x-5 gap-y-3 py-3",
        stack && "flex-col items-stretch justify-center sm:flex-row sm:items-center"
      )}
    >
      {htmlFor ? (
        <label htmlFor={htmlFor} className="min-w-0 flex-1 cursor-pointer">
          {text}
        </label>
      ) : (
        <div className="min-w-0 flex-1">{text}</div>
      )}
      {children}
    </div>
  )
}
