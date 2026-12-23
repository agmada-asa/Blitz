"use client"

/** Names a `.blitz` file in the dialogs that make and add one. */
import { FileIcon } from "@/components/ui/icon"

/** Shows the file's name, with its size when that is known. */
export function ShareFileLine({ name, detail }: { name: string; detail?: string }) {
  return (
    <p className="flex items-center gap-2.5 rounded-xl bg-muted px-3.5 py-3 text-[15px]">
      <FileIcon aria-hidden="true" className="size-5 shrink-0 text-brand" />
      <span className="min-w-0 flex-1 wrap-anywhere">{name}</span>
      {detail ? <span className="shrink-0 text-muted-foreground">{detail}</span> : null}
    </p>
  )
}
