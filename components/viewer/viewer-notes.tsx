"use client"

/** What a file's view says when there is nothing to show: that it is loading, or what went wrong. */

import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"

/** A message in the middle of the file's place. */
export function ViewerNote({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center overflow-y-auto px-6 pt-(--viewer-top) pb-(--viewer-bottom) text-center">
      <p className="text-xl font-semibold text-balance">{title}</p>
      {detail ? <p className="mt-2 max-w-sm text-[15px] leading-relaxed text-pretty text-muted-foreground">{detail}</p> : null}
      {children ? <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div> : null}
    </div>
  )
}

/** Holds the file's place while it loads. */
export function ViewerLoading() {
  return (
    <p role="status" className="absolute inset-0 flex items-center justify-center px-6 text-[15px] text-muted-foreground">
      Loading…
    </p>
  )
}

/** Says that a file couldn't be shown, with a way to try again. */
export function ViewerFailed({
  message,
  retry = "Try again",
  onRetry,
}: {
  message: string
  retry?: string
  onRetry: () => void
}) {
  return (
    <div
      role="alert"
      className="absolute inset-0 flex flex-col items-center justify-center gap-5 px-6 text-center text-[17px] text-pretty"
    >
      <p className="max-w-sm">{message}</p>
      <Button type="button" variant="secondary" size="pill-sm" onClick={onRetry}>
        {retry}
      </Button>
    </div>
  )
}
