"use client"

/**
 * Shows the sharing dialogs over whatever page is open. Menus ask for one with
 * `openShare` and `openImport`, and the Mac app opens a file by loading a page
 * with `?import=` in its address.
 */
import { useEffect, useRef, useState } from "react"

import { ImportDialog, ImportProblem, OpeningDialog } from "@/components/share/import-dialog"
import { ShareDialog } from "@/components/share/share-dialog"
import {
  IMPORT_EVENT,
  importAccept,
  loadOpenedShare,
  SHARE_EVENT,
  type OpenedShare,
  type ShareRequest,
} from "@/lib/client/share"
import type { ShareFileProblem } from "@/lib/share/format"

/** What is on screen. */
type Shown =
  | { dialog: "share"; request: ShareRequest }
  | { dialog: "opening"; file: File }
  | { dialog: "import"; opened: OpenedShare }
  | { dialog: "problem"; problem: ShareFileProblem; name: string }

/** Reasons the Mac app can give in the address instead of a file's token. */
const PROBLEMS: readonly string[] = ["newer", "damaged", "not-blitz"] satisfies ShareFileProblem[]

/** Renders whichever dialog was asked for. Mounted once for the whole app. */
export function ShareHost() {
  const [shown, setShown] = useState<Shown | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const close = () => setShown(null)

  useEffect(() => {
    /** Opens the share dialog a menu asked for. */
    const onShare = (event: Event) => setShown({ dialog: "share", request: (event as CustomEvent<ShareRequest>).detail })
    /** Asks for a file. The filter is set here because the server can't tell a phone from a computer. */
    const onImport = () => {
      if (!picker.current) return
      picker.current.accept = importAccept(navigator.userAgent, navigator.maxTouchPoints)
      picker.current.click()
    }
    window.addEventListener(SHARE_EVENT, onShare)
    window.addEventListener(IMPORT_EVENT, onImport)
    return () => {
      window.removeEventListener(SHARE_EVENT, onShare)
      window.removeEventListener(IMPORT_EVENT, onImport)
    }
  }, [])

  useEffect(() => {
    const address = new URL(window.location.href)
    const wanted = address.searchParams.get("import")
    if (!wanted) return
    const name = address.searchParams.get("file") || "This file"
    address.searchParams.delete("import")
    address.searchParams.delete("file")
    // Taken out first, so going back or reloading doesn't ask again.
    window.history.replaceState(window.history.state, "", address)
    if (PROBLEMS.includes(wanted)) {
      queueMicrotask(() => setShown({ dialog: "problem", problem: wanted as ShareFileProblem, name }))
      return
    }
    void loadOpenedShare(wanted).then(({ data }) => {
      if (data) setShown({ dialog: "import", opened: data })
    })
  }, [])

  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const [file] = event.target.files ?? []
          // Emptied, so the same file can be picked again.
          event.target.value = ""
          if (file) setShown({ dialog: "opening", file })
        }}
      />
      {shown?.dialog === "share" ? (
        <ShareDialog key={shown.request.id} request={shown.request} onClose={close} />
      ) : shown?.dialog === "opening" ? (
        <OpeningDialog
          file={shown.file}
          onOpened={(opened) => setShown({ dialog: "import", opened })}
          onProblem={(problem) => setShown({ dialog: "problem", problem, name: shown.file.name })}
          onClose={close}
        />
      ) : shown?.dialog === "import" ? (
        <ImportDialog opened={shown.opened} onClose={close} />
      ) : shown?.dialog === "problem" ? (
        <ImportProblem problem={shown.problem} name={shown.name} onClose={close} />
      ) : null}
    </>
  )
}
