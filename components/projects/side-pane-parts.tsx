"use client"

/**
 * The chat and source reader inside the learning side panel, downloaded apart
 * from the pages that can open it: they are large and most visits never open the
 * panel. A lesson is the exception and brings them with it, since downloading
 * them late made it slower to appear. Other pages ask for them as soon as it is on screen, so they are normally
 * there before the panel is opened. The panel itself loads with the page, so
 * its tabs, close button and focus work while they are still on their way.
 */

import { useLayoutEffect, useRef } from "react"

import type { ChatWorkspace } from "@/components/chat/chat-workspace"
import type { SourceReader } from "@/components/chat/source-pane"
import { Button } from "@/components/ui/button"
import { useLazyModule } from "@/hooks/use-lazy-module"
import { lazyModule } from "@/lib/client/lazy-module"

/** The panel's large parts. */
export type SidePaneParts = { ChatWorkspace: typeof ChatWorkspace; SourceReader: typeof SourceReader }

/** Those parts, downloaded on their own. */
const sidePaneParts = lazyModule(() =>
  Promise.all([import("@/components/chat/chat-workspace"), import("@/components/chat/source-pane")]).then(
    ([chat, source]) => ({ ChatWorkspace: chat.ChatWorkspace, SourceReader: source.SourceReader })
  )
)

/** Fetches the parts, for a page that can open the panel or the panel itself. */
export function useSidePaneParts() {
  return useLazyModule(sidePaneParts)
}

/**
 * Stands in for a part that hasn't arrived. It is replaced by itself once the
 * download succeeds, and keeps the keyboard in the panel when it is.
 * @param failed Whether the download is failing.
 * @param onClose Closes the panel, where nothing else on screen does.
 */
export function SidePanePartMissing({ failed, onClose }: { failed: boolean; onClose?: () => void }) {
  const box = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const node = box.current
    return () => {
      // Its buttons are about to go; without this the keyboard would fall back to the page.
      if (node?.contains(document.activeElement))
        node.closest<HTMLElement>('[data-slot="side-panel"]')?.focus({ preventScroll: true })
    }
  }, [])

  return (
    <div ref={box} className="flex flex-col items-center gap-4 px-6 py-10 text-center">
      <p role={failed ? "alert" : "status"} className="text-muted-foreground">
        {failed
          ? "This couldn't load. It will try again when Blitz can be reached. If it doesn't, reload the page."
          : "Opening…"}
      </p>
      <div className="flex gap-2">
        {onClose ? (
          <Button type="button" variant="secondary" className="rounded-full" onClick={onClose}>
            Close
          </Button>
        ) : null}
        {failed ? (
          <Button type="button" variant="brand" className="rounded-full" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        ) : null}
      </div>
    </div>
  )
}
