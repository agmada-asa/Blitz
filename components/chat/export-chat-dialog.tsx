"use client"

/**
 * The Export chat dialog: copies the open chat as Markdown or downloads it as
 * a file, with or without the agent's working notes and tool calls. Opened
 * from the chat workspace's chat menu.
 */
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  chatExportFilename,
  chatMarkdown,
  type ExportableMessage,
} from "@/lib/client/chat-export"

/** The chat being exported. */
type ExportChatProps = {
  title: string | undefined
  messages: readonly ExportableMessage[]
}

/**
 * Shows the export choices while `open`. Each opening starts with agent
 * activity included and no notice.
 */
export function ExportChatDialog({
  open,
  onOpenChange,
  ...chat
}: ExportChatProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby="export-chat-description">
        <ExportChatContent {...chat} />
      </DialogContent>
    </Dialog>
  )
}

/** The dialog's body, mounted only while it is open so its choices reset. */
function ExportChatContent({ title, messages }: ExportChatProps) {
  const [includeAgentActivity, setIncludeAgentActivity] = useState(true)
  const [notice, setNotice] = useState("")
  const markdown = () => chatMarkdown(title, messages, includeAgentActivity)

  /** Copies the transcript to the clipboard and reports recoverable errors. */
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(markdown())
      setNotice("Chat copied to clipboard.")
    } catch {
      setNotice("Clipboard access failed. Try downloading the Markdown file.")
    }
  }

  /** Downloads the transcript as a Markdown file. */
  const download = (): void => {
    const blob = new Blob([markdown()], {
      type: "text/markdown;charset=utf-8",
    })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = chatExportFilename(title)
    anchor.click()
    URL.revokeObjectURL(url)
    setNotice("Markdown file downloaded.")
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Export chat</DialogTitle>
        <DialogDescription id="export-chat-description">
          Save the whole conversation as Markdown.
        </DialogDescription>
      </DialogHeader>
      <label className="flex cursor-pointer items-start gap-3 text-base">
        <Checkbox
          checked={includeAgentActivity}
          onCheckedChange={(checked) => setIncludeAgentActivity(checked === true)}
          className="mt-1"
        />
        Include working notes and tool calls
      </label>
      <p aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
        {notice}
      </p>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={() => void copy()}>
          Copy
        </Button>
        <Button type="button" variant="brand" onClick={download}>
          Download
        </Button>
      </DialogFooter>
    </>
  )
}
