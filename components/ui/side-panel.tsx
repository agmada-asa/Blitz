"use client"

/**
 * One panel that sits beside the page on wide screens and rises over it as a
 * sheet, a modal dialog, on narrow ones. The sheet leaves the top of the page in
 * view, so the question or line it is about can still be read.
 *
 * It is a single element in both layouts, so crossing the breakpoint restyles
 * it and never remounts what's inside: typed text, scroll positions and a
 * streaming reply all carry on. The shared `Dialog` can't do that, because it
 * moves its content to the end of the page.
 */

import { FocusScope } from "radix-ui/internal"
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react"

import { cn } from "@/lib/utils"

/** Props for {@link SidePanel}. */
type SidePanelProps = {
  /** Cover the page as a modal dialog instead of sitting beside it. */
  modal: boolean
  /** Accessible name in the current layout. */
  label: string
  /** Escape was pressed and nothing inside the panel used it. */
  onEscape: () => void
  children: ReactNode
}

/**
 * Makes the page around a panel unreachable and stops it scrolling.
 *
 * Only the app's own tree is affected: menus and dialogs opened from the panel
 * are attached to the body, and live regions stay readable to screen readers.
 *
 * @param panel - The panel that stays usable.
 * @returns Puts the page back as it was.
 */
function isolate(panel: HTMLElement): () => void {
  const blocked: HTMLElement[] = []
  for (
    let node = panel;
    node.parentElement && node.parentElement !== document.body;
    node = node.parentElement
  )
    for (const sibling of node.parentElement.children)
      if (
        sibling !== node &&
        sibling instanceof HTMLElement &&
        !sibling.inert &&
        !sibling.hasAttribute("aria-live") &&
        !sibling.hasAttribute("data-side-panel-backdrop")
      ) {
        sibling.inert = true
        blocked.push(sibling)
      }
  const root = document.documentElement
  const overflow = root.style.overflow
  root.style.overflow = "hidden"
  return () => {
    for (const element of blocked) element.inert = false
    root.style.overflow = overflow
  }
}

/**
 * Renders the panel in either layout. While modal it keeps focus inside, loops
 * Tab, hides the page behind it and closes on Escape from anywhere. Beside the
 * page it closes on Escape only when focus is inside it. It never moves focus
 * when it closes; the page that opened it knows where focus belongs.
 */
export function SidePanel({ modal, label, onEscape, children }: SidePanelProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!modal || !panel) return
    const active = document.activeElement
    // Focus already in the panel, or in a menu or dialog opened from it, stays where it is.
    const behind =
      !active ||
      active === document.body ||
      (!panel.contains(active) &&
        [...document.body.children].some(
          (child) => child.contains(panel) && child.contains(active)
        ))
    const restore = isolate(panel)
    if (behind) panel.focus({ preventScroll: true })
    return restore
  }, [modal])

  useEffect(() => {
    if (!modal) return
    /** Closes on Escape, unless a menu, dialog or field inside used it first. */
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      onEscape()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [modal, onEscape])

  return (
    <>
    {/* Shows the page the panel is about, dimmed, and closes the panel when tapped. */}
    {modal ? (
      <div
        aria-hidden="true"
        data-side-panel-backdrop=""
        onClick={onEscape}
        className="fixed inset-0 z-40 bg-black/40 duration-150 animate-in fade-in-0 motion-reduce:animate-none"
      />
    ) : null}
    <FocusScope.Root
      asChild
      trapped={modal}
      loop={modal}
      onMountAutoFocus={(event) => event.preventDefault()}
      onUnmountAutoFocus={(event) => event.preventDefault()}
    >
      <div
        ref={panelRef}
        role={modal ? "dialog" : "complementary"}
        aria-modal={modal || undefined}
        aria-label={label}
        data-slot="side-panel"
        data-state={modal ? "open" : undefined}
        className={cn(
          "flex min-h-0 min-w-0 flex-col outline-none",
          modal
            ? "fixed inset-x-0 bottom-0 z-50 h-[82dvh] overflow-hidden rounded-t-3xl border-t bg-background text-sm text-foreground shadow-2xl duration-200 data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-10 motion-reduce:animate-none"
            : "h-full border-l bg-background"
        )}
        onKeyDown={(event) => {
          // A menu or dialog inside the panel closes itself first.
          if (!modal && event.key === "Escape" && !event.defaultPrevented)
            onEscape()
        }}
      >
        {children}
      </div>
    </FocusScope.Root>
    </>
  )
}
