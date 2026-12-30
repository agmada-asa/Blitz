"use client"

/**
 * The navigation as a menu behind the Blitz logo, for learners who chose that
 * over the sidebar. It opens as the pointer reaches the logo, or on a press,
 * and closes soon after the pointer leaves. In the Mac app the window's close,
 * minimise and zoom buttons are along its top, and hidden while it is closed.
 */

import { usePathname } from "next/navigation"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
} from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { useWindowButtons, type WindowButtonsPlace } from "@/hooks/use-window-buttons"
import { isWide, subscribeWide } from "@/lib/client/wide-window"
import { cn } from "@/lib/utils"

/** How long the pointer may be off the menu before it closes, so cutting a corner doesn't close it. */
const LEAVE_MS = 160

/** The window's buttons above the sidebar: over its middle, and level with the middle of the page's header. */
const BUTTONS_BY_SIDEBAR: WindowButtonsPlace = { x: 14, y: 32 }

/** The window's buttons in the open menu, the same distance from its top and side. */
const BUTTONS_IN_MENU: WindowButtonsPlace = { x: 22, y: 22 }

/** The window's buttons above a phone's page, in the strip kept for them (`--window-strip` in `app/navigation.css`). */
const BUTTONS_IN_STRIP: WindowButtonsPlace = { x: 10, y: 7 }

/**
 * How tall the top of the page is in each case, which has the window's buttons
 * in its middle on Windows and Linux: as far below the floating header as above
 * it, the header across the page, and the strip.
 */
const TOP_HEIGHT = { sidebar: 78, menu: 64, strip: 32 }

/** The height of the menu's top row in pixels, matching its `pt-13`. */
const TOP_ROW = 52

/**
 * Renders the logo and its menu, and keeps the window's buttons where the
 * chosen navigation has room for them.
 * @param inUse Whether this is the learner's choice; the stylesheet hides it otherwise.
 * @param unread Marks the logo, as the count itself is inside the menu.
 * @param children The navigation's items.
 */
export function LogoMenu({
  inUse,
  unread,
  children,
}: {
  inUse: boolean
  unread: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const [openedOn, setOpenedOn] = useState(pathname)
  const rootRef = useRef<HTMLDivElement>(null)
  const logoRef = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | undefined>(undefined)

  const wide = useSyncExternalStore(subscribeWide, isWide, () => true)
  useWindowButtons(
    !wide ? BUTTONS_IN_STRIP : !inUse ? BUTTONS_BY_SIDEBAR : open ? BUTTONS_IN_MENU : null,
    TOP_HEIGHT[!wide ? "strip" : inUse ? "menu" : "sidebar"]
  )

  // Going somewhere from the menu is what it was opened for.
  if (openedOn !== pathname) {
    setOpenedOn(pathname)
    setOpen(false)
  }

  /** Opens the menu, or keeps it open. */
  const show = useCallback((): void => {
    window.clearTimeout(timer.current)
    setOpen(true)
  }, [])

  /** Closes the menu unless the pointer comes back in time, or the keyboard is using it. */
  const hideSoon = useCallback((): void => {
    if (rootRef.current?.querySelector(":focus-visible")) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), LEAVE_MS)
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  // The window's own buttons take the pointer from the page, which hears that it
  // left. So leaving onto them keeps the menu open, and it closes once the
  // pointer turns up anywhere else on the page.
  useEffect(() => {
    if (!open) return
    /** Closes the menu for a pointer that is somewhere else on the page. */
    function onPointer(event: globalThis.PointerEvent): void {
      if (!(event.target instanceof Node) || rootRef.current?.contains(event.target)) return
      if (event.type === "pointerdown") setOpen(false)
      else if (event.pointerType === "mouse") hideSoon()
    }
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("pointerover", onPointer)
    return () => {
      document.removeEventListener("pointerdown", onPointer)
      document.removeEventListener("pointerover", onPointer)
    }
  }, [open, hideSoon])

  /** Closes as the mouse leaves, unless it went onto the window's buttons. */
  function onPointerLeave(event: PointerEvent): void {
    if (event.pointerType !== "mouse") return
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    const ontoButtons =
      document.documentElement.hasAttribute("data-window-buttons") && x > 0 && x < box.width && y > 0 && y < TOP_ROW
    if (!ontoButtons) hideSoon()
  }

  return (
    <div
      ref={rootRef}
      // It is the size of the menu even while that is closed, when only the logo
      // may answer the pointer: the rest is over the page.
      className={cn("peer/menu fixed top-2 left-2 z-50 hidden nav-menu:block", !open && "pointer-events-none")}
      data-open={open ? "" : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") show()
      }}
      onPointerLeave={onPointerLeave}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return
        event.stopPropagation()
        logoRef.current?.focus()
        setOpen(false)
      }}
      onBlur={(event) => {
        // Tabbing past the last item closes it.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={logoRef}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        // The mouse has opened it by now, and a press shouldn't shut it again.
        onClick={(event) => (event.detail === 0 && open ? setOpen(false) : show())}
        className={cn(
          "pointer-events-auto absolute top-0.5 left-1.5 z-10 grid size-11 cursor-pointer place-items-center rounded-full transition-[opacity,background-color] duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          // In the Mac app the window's buttons take its place.
          open ? "window-buttons:pointer-events-none window-buttons:opacity-0" : "hover:bg-muted"
        )}
      >
        <BlitzLogo size={28} />
        {unread && !open ? (
          <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-brand ring-2 ring-background" />
        ) : null}
      </button>
      <div
        className={cn(
          "w-53 origin-top-left rounded-[26px] bg-popover p-2 pt-13 text-popover-foreground shadow-xl ring-1 ring-(--floating-line) transition-[opacity,scale,visibility] duration-200 ease-out",
          !open && "invisible scale-95 opacity-0 duration-120"
        )}
      >
        {/* Only while it is open, or it could take presses meant for the page's header. Without the
            window's buttons there it is the logo's place, and moving the window from it would take
            the pointer off the logo, which closes the menu. */}
        {open ? <div data-window-drag="" className="absolute inset-x-0 top-0 hidden h-13 window-buttons:block" /> : null}
        <nav
          aria-label="Primary navigation"
          className="flex flex-col gap-0.5"
          // Search opens over the page, and a link may lead to the page already showing.
          onClick={() => setOpen(false)}
        >
          {children}
        </nav>
      </div>
    </div>
  )
}
