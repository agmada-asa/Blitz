"use client"

/**
 * The learning side panel, downloaded apart from the pages that can open it: it
 * holds the whole chat workspace and source readers, which most visits never
 * use. It is fetched when a page is quiet, and until it arrives an empty panel
 * stands in with a way to close it or try again.
 */

import type { LearningSidePaneProps } from "@/components/projects/learning-side-pane"
import { Button } from "@/components/ui/button"
import { SidePanel } from "@/components/ui/side-panel"
import { useLazyModule, usePreloadWhenIdle } from "@/hooks/use-lazy-module"
import { useWideScreen } from "@/hooks/use-wide-screen"
import { lazyModule } from "@/lib/client/lazy-module"

/** The panel's code. */
const sidePane = lazyModule(() => import("@/components/projects/learning-side-pane"))

/** Fetches the panel ahead of time, for a page that can open it. */
export function usePreloadLearningSidePane(): void {
  usePreloadWhenIdle(sidePane)
}

/** `LearningSidePane`, once its code is here. */
export function LazyLearningSidePane(props: LearningSidePaneProps) {
  const { loaded, failed, retry } = useLazyModule(sidePane, true)
  const wide = useWideScreen()
  if (loaded) return <loaded.LearningSidePane {...props} />
  return (
    <SidePanel modal={!wide} label={wide ? "Learning side panel" : "Learning tools"} onEscape={props.onClose}>
      <div className="flex flex-col items-center gap-4 px-6 py-10 text-center">
        <p role={failed ? "alert" : "status"} className="text-muted-foreground">
          {failed ? "This panel couldn't load. Check that Blitz is still running, then try again." : "Opening…"}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="rounded-full" onClick={props.onClose}>
            Close
          </Button>
          {failed ? (
            <Button type="button" variant="brand" className="rounded-full" onClick={retry}>
              Try again
            </Button>
          ) : null}
        </div>
      </div>
    </SidePanel>
  )
}
