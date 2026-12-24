"use client"

/**
 * Shows the sharing dialogs over whatever page is open. Menus ask for one with
 * `openShare` and `openImport`, and the Mac app opens a file by loading a page
 * with `?import=` in its address.
 *
 * This is on every route, so the dialogs are downloaded apart from it: when the
 * page is quiet, or when one is first asked for.
 */
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useLazyModule, usePreloadWhenIdle } from "@/hooks/use-lazy-module"
import { lazyModule } from "@/lib/client/lazy-module"
import {
  dropOpenedShare,
  IMPORT_EVENT,
  loadOpenedShare,
  SHARE_EVENT,
  type OpenedShare,
  type ShareRequest,
} from "@/lib/client/share"
import type { ShareFileProblem } from "@/lib/share/format"

/** The dialogs for a file someone sent. */
const importDialogs = lazyModule(() => import("@/components/share/import-dialog"))
/** The dialog that makes a file. */
const shareDialogs = lazyModule(() => import("@/components/share/share-dialog"))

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
  usePreloadWhenIdle(shareDialogs)
  usePreloadWhenIdle(importDialogs)
  const sharing = useLazyModule(shareDialogs, shown?.dialog === "share")
  const importing = useLazyModule(importDialogs, shown !== null && shown.dialog !== "share")
  /** The code for the dialog that is wanted. */
  const wanted = shown?.dialog === "share" ? sharing : importing

  useEffect(() => {
    /** Opens the share dialog a menu asked for. */
    const onShare = (event: Event) => setShown({ dialog: "share", request: (event as CustomEvent<ShareRequest>).detail })
    /** Asks for a file. */
    const onImport = () => picker.current?.click()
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
      {/* Any file can be picked: a phone greys out the ones whose kind it doesn't know. */}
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
      {shown === null ? null : shown.dialog === "share" && sharing.loaded ? (
        <sharing.loaded.ShareDialog key={shown.request.id} request={shown.request} onClose={close} />
      ) : shown.dialog === "opening" && importing.loaded ? (
        <importing.loaded.OpeningDialog
          file={shown.file}
          onOpened={(opened) => setShown({ dialog: "import", opened })}
          onProblem={(problem) => setShown({ dialog: "problem", problem, name: shown.file.name })}
          onClose={close}
        />
      ) : shown.dialog === "import" && importing.loaded ? (
        <importing.loaded.ImportDialog opened={shown.opened} onClose={close} />
      ) : shown.dialog === "problem" && importing.loaded ? (
        <importing.loaded.ImportProblem problem={shown.problem} name={shown.name} onClose={close} />
      ) : (
        <WaitingDialog
          failed={wanted.failed}
          onRetry={wanted.retry}
          onClose={() => {
            if (shown.dialog === "import") dropOpenedShare(shown.opened.token)
            close()
          }}
        />
      )}
    </>
  )
}

/** Stands in for a dialog whose code is still on its way, or didn't arrive. */
function WaitingDialog({ failed, onRetry, onClose }: { failed: boolean; onRetry: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="pr-8">{failed ? "This couldn't open" : "Opening…"}</DialogTitle>
          <DialogDescription role={failed ? "alert" : "status"}>
            {failed ? "Check that Blitz is still running, then try again." : "This takes a moment on a slow connection."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {failed ? (
            <Button variant="brand" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
